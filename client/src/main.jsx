import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut } from 'firebase/auth'
import { collection, onSnapshot } from 'firebase/firestore'
import { auth, db } from './firebase'
import Admin from './Admin'
import './style.css'

const day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA') }
const nice = s => new Date(s + 'T00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '')
export const run = p => p.catch(e => alert(e.message))
export function useLive(makeQuery, key) {
  const [rows, set] = useState([])
  useEffect(() => onSnapshot(makeQuery(), s => set(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => alert(e.message)), [key])
  return rows
}

async function taskApi(path = '', options = {}) {
  const user = auth.currentUser
  if (!user) throw new Error('Sign in again')
  const response = await fetch(API_URL + '/api/tasks' + path, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + await user.getIdToken(),
      'Content-Type': 'application/json',
      ...options.headers
    }
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || 'The server could not complete your request.')
  }
  return response.status === 204 ? null : response.json()
}

function useApiTasks() {
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const reload = async () => {
    setLoading(true); setError('')
    try { setTasks(await taskApi()) }
    catch (e) { setError(e.message || 'Could not load tasks. Please try again.') }
    finally { setLoading(false) }
  }
  useEffect(() => { reload() }, [])
  return [tasks, reload, loading, error]
}

function Login() {
  const [isNew, setNew] = useState(false), [error, setError] = useState('')
  async function submit(e) {
    e.preventDefault()
    const { name, email, password } = Object.fromEntries(new FormData(e.target))
    try {
      if (!isNew) await signInWithEmailAndPassword(auth, email, password)
      else { const { user } = await createUserWithEmailAndPassword(auth, email, password); await updateProfile(user, { displayName: name }); location.reload() }
    } catch (e) { setError(e.message) }
  }
  return <form className="card login" onSubmit={submit}>
    <h2><span className="logo">SF</span> StudyFlow</h2>
    {isNew && <input name="name" placeholder="Full name" required />}
    <input name="email" type="email" placeholder="Email" required />
    <input name="password" type="password" placeholder="Password" minLength="6" required />
    {error && <p className="red">{error}</p>}
    <button className="primary">{isNew ? 'Create account' : 'Sign in'}</button>
    <button type="button" onClick={() => setNew(!isNew)}>{isNew ? 'I have an account' : 'Create an account'}</button>
  </form>
}

function TaskForm({ task, courses, close, reload }) {
  const [saving, setSaving] = useState(false)
  async function save(e) {
    e.preventDefault(); setSaving(true)
    const data = Object.fromEntries(new FormData(e.target))
    try {
      if (task.id) await taskApi('/' + task.id, { method: 'PUT', body: JSON.stringify(data) })
      else await taskApi('', { method: 'POST', body: JSON.stringify({ ...data, done: false, createdAt: Date.now() }) })
      await reload(); close()
    } catch (e) { alert(e.message) }
    finally { setSaving(false) }
  }
  const select = (name, list, value) => <select name={name} defaultValue={value}>{list.map(x => <option key={x}>{x}</option>)}</select>
  return <div className="overlay" onMouseDown={e => e.target === e.currentTarget && close()}><form className="card modal" onSubmit={save}>
    <h3>{task.id ? 'Edit task' : 'Add task'}</h3>
    <label>Title<input name="title" defaultValue={task.title || ''} required /></label>
    <label>Description<textarea name="description" defaultValue={task.description || ''} /></label>
    <label>Course<input name="course" list="codes" defaultValue={task.course || ''} required /></label>
    <datalist id="codes">{courses.map(c => <option key={c.id} value={c.code}>{c.name}</option>)}</datalist>
    <div className="form-grid">{select('type', ['Assignment', 'Lab', 'Exam Prep', 'Exam', 'Project'], task.type || 'Assignment')}{select('priority', ['High', 'Medium', 'Low'], task.priority || 'Medium')}</div>
    <label>Due date<input name="due" type="date" defaultValue={task.due || day()} required /></label>
    <div className="row"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={saving}>{saving ? 'Saving...' : 'Save task'}</button></div>
  </form></div>
}

function TaskCard({ task, setEditing, reload, openDetail }) {
  const toggle = async () => {
    try { await taskApi('/' + task.id, { method: 'PATCH', body: JSON.stringify({ done: !task.done, completedAt: task.done ? null : Date.now() }) }); await reload() }
    catch (e) { alert(e.message) }
  }
  const remove = async () => {
    if (!confirm(`Delete "${task.title}"?`)) return
    try { await taskApi('/' + task.id, { method: 'DELETE' }); await reload() } catch (e) { alert(e.message) }
  }
  return <article className={'card task-card ' + (task.done ? 'done' : '')}>
    <button className={'done-toggle ' + (task.done ? 'is-done' : '')} onClick={toggle} aria-label={task.done ? 'Mark pending' : 'Mark done'}>{task.done ? '✓' : ''}</button>
    <div className="grow"><h4 className="task-title" onClick={()=>openDetail&&openDetail(task)}>{task.title}</h4>{task.description&&<p>{task.description}</p>}<div>
      <span className={'chip ' + task.priority}>{task.priority}</span><span className="chip">{task.course}</span><span className="chip">{nice(task.due)}</span>
    </div></div>
    <div className="task-actions"><button onClick={() => setEditing(task)}>Edit</button><button className="danger" onClick={remove}>Delete</button></div>
  </article>
}

function Analytics({ tasks, done, pending, overdue, pct }) {
  const circumference = 289
  const offset = circumference * (1 - pct / 100)
  const week = [-6,-5,-4,-3,-2,-1,0].map(day)
  const bars = week.map(d => tasks.filter(t => t.due === d).length)
  const max = Math.max(3, ...bars)
  const courseMap = {}
  tasks.forEach(t => courseMap[t.course || 'Unassigned'] = (courseMap[t.course || 'Unassigned'] || 0) + 1)
  return <section className="analytics-grid">
    <div className="card svg-stat"><h3>Completion ratio</h3><svg viewBox="0 0 120 120" role="img" aria-label={`${pct}% complete`}>
      <circle cx="60" cy="60" r="46" fill="none" stroke="#e8eaf2" strokeWidth="12"/>
      <circle cx="60" cy="60" r="46" fill="none" stroke="#635bdb" strokeWidth="12" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={offset} transform="rotate(-90 60 60)"/>
      <text x="60" y="66" textAnchor="middle">{pct}%</text></svg><p><b className="green">{done}</b> done · <b className="red">{pending}</b> pending</p></div>
    <div className="card"><h3>Deadline load</h3><svg className="bar-chart" viewBox="0 0 420 180" role="img" aria-label="Weekly deadline load">
      {bars.map((n,i) => <g key={i}><rect x={28+i*54} y={145-n/max*120} width="34" height={n/max*120} rx="5" fill="#635bdb"/><text x={45+i*54} y="168" textAnchor="middle">{new Date(week[i]+'T00:00').toLocaleDateString('en-US',{weekday:'narrow'})}</text></g>)}
    </svg></div>
    <div className="card"><h3>Course distribution</h3><svg className="pie-chart" viewBox="0 0 220 220" role="img" aria-label="Tasks by course">
      {Object.entries(courseMap).map(([course,count],i) => {
        const total = tasks.length || 1, start = Object.entries(courseMap).slice(0,i).reduce((s,[,n]) => s+n/total*360,0), end = start+count/total*360
        const point = (a,r=76) => [110+Math.cos((a-90)*Math.PI/180)*r,110+Math.sin((a-90)*Math.PI/180)*r]
        const [x1,y1]=point(start),[x2,y2]=point(end),large=end-start>180?1:0
        return <path key={course} d={`M110 110 L${x1} ${y1} A76 76 0 ${large} 1 ${x2} ${y2} Z`} fill={['#635bdb','#42a5f5','#ec4899','#f59e0b','#10b981'][i%5]}/>
      })}<circle cx="110" cy="110" r="38" fill="white"/><text x="110" y="116" textAnchor="middle">{tasks.length}</text>
    </svg><div className="legend">{Object.keys(courseMap).map((c,i)=><span key={c}><i style={{background:['#635bdb','#42a5f5','#ec4899','#f59e0b','#10b981'][i%5]}}/> {c}</span>)}</div></div>
  </section>
}

function App({ user, isAdmin }) {
  const [tasks, reloadTasks, loading, error] = useApiTasks()
  const courses = useLive(() => collection(db, 'courses'), 'courses')
  const [page,setPage]=useState('Dashboard'),[admin,setAdmin]=useState(false),[view,setView]=useState('List')
  const [search,setSearch]=useState(''),[status,setStatus]=useState('All'),[priority,setPriority]=useState('All'),[course,setCourse]=useState('All')
  const [editing,setEditing]=useState(null),[detail,setDetail]=useState(null),[sort,setSort]=useState('Due date'),[calendarMode,setCalendarMode]=useState('Monthly'),[api,setApi]=useState('Checking')

  useEffect(() => {
    const ping=async()=>{const t=Date.now();try{const r=await fetch(API_URL+'/api/health');setApi(r.ok?`${Date.now()-t}ms Healthy`:'Offline')}catch{setApi('Offline')}}
    ping()
    const key=e=>{if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();document.getElementById('search')?.focus()}else if(e.key.toLowerCase()==='n'&&!e.metaKey&&!e.ctrlKey&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){e.preventDefault();setEditing({})}}
    addEventListener('keydown',key);return()=>removeEventListener('keydown',key)
  },[])

  const today=day(),name=user.displayName||user.email
  const sorted=[...tasks].sort((a,b)=>String(a.due||'').localeCompare(String(b.due||'')))
  const pending=sorted.filter(t=>!t.done),done=tasks.length-pending.length,overdue=pending.filter(t=>t.due<today).length,pct=tasks.length?Math.round(done/tasks.length*100):0
  const q=search.toLowerCase()
  const filtered=sorted.filter(t=>
    (t.title+' '+t.course+' '+(t.description||'')).toLowerCase().includes(q) &&
    (status==='All'||(status==='Done'?t.done:!t.done)) &&
    (priority==='All'||t.priority===priority) &&
    (course==='All'||t.course===course))
  const clear=()=>{setSearch('');setStatus('All');setPriority('All');setCourse('All')}
  const ordered=[...filtered].sort((a,b)=>{
    if(sort==='Title')return String(a.title||'').localeCompare(String(b.title||''))
    if(sort==='Priority')return ['High','Medium','Low'].indexOf(a.priority||'Low')-['High','Medium','Low'].indexOf(b.priority||'Low')
    return String(a.due||'').localeCompare(String(b.due||''))
  })

  const stats=<section className="stats">{[['Total Tasks',tasks.length],['Pending',pending.length,'blue'],['Completed',done,'green'],['Overdue',overdue,'red'],['Completion',pct+'%']].map(([l,v,c])=><div className="card" key={l}><small>{l}</small><b className={c||''}>{v}</b></div>)}</section>
  const filters=<div className="filters card"><input placeholder="Search title, course, or description" value={search} onChange={e=>setSearch(e.target.value)}/>
    <select value={status} onChange={e=>setStatus(e.target.value)}><option>All</option><option>Pending</option><option>Done</option></select>
    <select value={priority} onChange={e=>setPriority(e.target.value)}><option>All</option><option>High</option><option>Medium</option><option>Low</option></select>
    <select value={course} onChange={e=>setCourse(e.target.value)}><option>All</option>{[...new Set([...courses.map(c=>c.code),...tasks.map(t=>t.course)])].filter(Boolean).map(c=><option key={c}>{c}</option>)}</select>
    <select aria-label="Sort tasks" value={sort} onChange={e=>setSort(e.target.value)}><option>Due date</option><option>Priority</option><option>Title</option></select>
    <button onClick={clear}>Clear filters</button></div>
  const cardList=<div className="task-list">{ordered.map(t=><TaskCard key={t.id} task={t} setEditing={setEditing} openDetail={setDetail} reload={reloadTasks}/>)}</div>
  const examList=<div className="task-list">{ordered.filter(t=>String(t.type||'').startsWith('Exam')).map(t=><TaskCard key={t.id} task={t} setEditing={setEditing} openDetail={setDetail} reload={reloadTasks}/>)}</div>
  const kanban=<div className="kanban">{[['Pending',pending],['Done',tasks.filter(t=>t.done)],['Overdue',pending.filter(t=>t.due<today)]].map(([label,items])=><section className="card" key={label}><h3>{label} <span className="count">{items.length}</span></h3>{items.filter(t=>filtered.some(f=>f.id===t.id)).map(t=><TaskCard key={t.id} task={t} setEditing={setEditing} openDetail={setDetail} reload={reloadTasks}/>)}</section>)}</div>
  const calendarDates=[...Array(35)].map((_,i)=>{
    const now=new Date(), first=new Date(now.getFullYear(),now.getMonth(),1)
    return new Date(now.getFullYear(),now.getMonth(),1-first.getDay()+i)
  })
  const calendar=<div className="calendar card">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><b key={d}>{d}</b>)}{calendarDates.map(d=>{const key=d.toLocaleDateString('en-CA'),items=filtered.filter(t=>t.due===key);return <div className={'cal-day '+(key===today?'today':'')} key={key}><small>{d.getDate()}</small>{items.slice(0,3).map(t=><button key={t.id} onClick={()=>setEditing(t)}>{t.title}</button>)}</div>})}</div>
  const calendarView=<><div className="row calendar-controls"><h3>{calendarMode} calendar</h3><div className="view-switch">{['Daily','Weekly','Monthly'].map(v=><button key={v} className={calendarMode===v?'active':''} onClick={()=>setCalendarMode(v)}>{v}</button>)}</div></div>{calendarMode==='Daily'?<div className="card day-agenda"><h3>{nice(today)}</h3>{ordered.filter(t=>t.due===today).map(t=><TaskCard key={t.id} task={t} setEditing={setEditing} openDetail={setDetail} reload={reloadTasks}/>)}</div>:calendarMode==='Weekly'?<div className="weekly-card card">{[-3,-2,-1,0,1,2,3].map(n=>{const d=day(n);return <div key={d}><b>{new Date(d+'T00:00').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</b>{ordered.filter(t=>t.due===d).map(t=><button key={t.id} onClick={()=>setDetail(t)}>{t.title}</button>)}</div>})}</div>:calendar}</>

  const activity=tasks.filter(t=>t.completedAt||t.createdAt).sort((a,b)=>((b.completedAt||b.createdAt||0)-(a.completedAt||a.createdAt||0))).slice(0,5)
  async function inlineAdd(e){
    e.preventDefault();const form=new FormData(e.target),title=String(form.get('title'||'')).trim();if(!title)return
    try{await taskApi('',{method:'POST',body:JSON.stringify({title,course:form.get('course')||'General',due:form.get('due')||today,type:'Assignment',priority:'Medium',done:false,createdAt:Date.now()})});e.target.reset();await reloadTasks()}catch(e){alert(e.message)}
  }
  const views={
    Dashboard:<><section className="card hero"><div><strong>{new Date().toLocaleDateString('en-US',{dateStyle:'full'})}</strong><h1>Welcome back, {name}</h1><p>You have {pending.length} pending tasks across {new Set(pending.map(t=>t.course)).size} courses.</p></div><button className="soft" onClick={()=>setPage('Tasks')}>Open task board</button></section>{stats}<section className="dashboard-grid"><div className="card"><h3>Today's tasks</h3>{pending.filter(t=>t.due===today).map(t=><TaskCard key={t.id} task={t} setEditing={setEditing} openDetail={setDetail} reload={reloadTasks}/>)}</div><aside><div className="card"><h3>Upcoming deadlines</h3>{pending.filter(t=>t.due>=today).slice(0,5).map(t=><div className="deadline" key={t.id}><b>{t.title}</b><small>{t.course} · {nice(t.due)}</small></div>)}</div><div className="card"><h3>Recent activity</h3>{activity.map(t=><div className="deadline" key={t.id}><b>{t.done?'Completed':'Created'}: {t.title}</b><small>{nice(t.due)}</small></div>)}</div></aside></section><Analytics tasks={tasks} done={done} pending={pending.length} overdue={overdue} pct={pct}/></>,
    Tasks:<><div className="page-heading"><div><h1>Tasks</h1><p>{filtered.length} of {tasks.length} tasks</p></div><div className="view-switch">{['List','Kanban','Calendar'].map(v=><button className={view===v?'active':''} key={v} onClick={()=>setView(v)}>{v}</button>)}</div></div>{filters}<form className="inline-add card" onSubmit={inlineAdd}><input name="title" placeholder="Quick add a task" required/><input name="course" placeholder="Course" list="codes"/><input name="due" type="date" defaultValue={today}/><button className="primary">Add</button></form>{view==='List'?cardList:view==='Kanban'?kanban:calendarView}</>,
    Analytics:<><h1>Analytics</h1>{stats}<Analytics tasks={tasks} done={done} pending={pending.length} overdue={overdue} pct={pct}/></>,
    Courses:<><div className="page-heading"><h1>Courses</h1></div><div className="course-grid">{courses.map(c=>{const all=tasks.filter(t=>t.course===c.code),complete=all.filter(t=>t.done).length;return <div className="card course" key={c.id}><span className="course-icon">{c.code?.slice(0,2)}</span><h3>{c.name}</h3><p>{c.code}</p><progress value={complete} max={all.length||1}/><small>{complete}/{all.length} completed</small></div>})}</div></>,
    Exams:<><h1>Exams & Exam Prep</h1>{filters}<div className="exam-grid">{ordered.filter(t=>String(t.type||'').startsWith('Exam')).map(t=>{const days=Math.ceil((new Date(t.due+'T00:00')-new Date())/86400000);return <div className="card exam-card" key={t.id}><span className={'prep-status '+(t.done?'done':'')}>{t.done?'Ready':days<=7?'Final prep':'In progress'}</span><h3>{t.title}</h3><p>{t.course}</p><b>{days>=0?`${days} days left`:'Past due'}</b><div className="row"><button onClick={()=>setDetail(t)}>View</button><button className="primary" onClick={()=>setEditing(t)}>Edit prep</button></div></div>})}</div></>
  }

  return <>
    <header><span className="brand"><span className="logo">SF</span><b>StudyFlow</b></span><span className="chip role">{admin?'Admin':'Student'}</span><span className="grow"/><input id="search" className="header-search" placeholder="Search tasks  ⌘K" value={search} onChange={e=>{setSearch(e.target.value);setPage('Tasks');setAdmin(false)}}/><button className="health" onClick={()=>setApi('Checking')}>API {api} ↻</button><button className="primary" onClick={()=>setEditing({})}>+ Add Task</button>{isAdmin&&<button onClick={()=>setAdmin(!admin)}>{admin?'Student view':'Admin view'}</button>}<button onClick={()=>signOut(auth)}>Sign out</button></header>
    <div className="layout"><nav>{['Dashboard','Tasks','Analytics','Courses','Exams'].map(p=><button key={p} className={!admin&&p===page?'active':''} onClick={()=>{setPage(p);setAdmin(false)}}>{p}{p==='Tasks'&&<span className="count">{pending.length}</span>}</button>)}</nav>
      <main>{loading?<div className="card loading" role="status">Loading...</div>:error?<div className="card error" role="alert"><h3>We couldn't load your tasks</h3><p>{error}</p><button className="primary" onClick={reloadTasks}>Retry</button></div>:admin?<Admin courses={courses}/>:views[page]}</main></div>
    {editing&&<TaskForm task={editing} courses={courses} close={()=>setEditing(null)} reload={reloadTasks}/>}
    {detail&&<aside className="detail-drawer" aria-label="Task details"><div className="detail-head"><h3>Task details</h3><button onClick={()=>setDetail(null)}>×</button></div><h2>{detail.title}</h2>{detail.description&&<p>{detail.description}</p>}<dl><dt>Status</dt><dd>{detail.done?'Done':'Pending'}</dd><dt>Course</dt><dd>{detail.course}</dd><dt>Type</dt><dd>{detail.type||'Assignment'}</dd><dt>Priority</dt><dd>{detail.priority||'Medium'}</dd><dt>Due</dt><dd>{nice(detail.due)}</dd></dl><div className="row"><button onClick={()=>{setEditing(detail);setDetail(null)}}>Edit</button><button className="primary" onClick={()=>{setDetail(null);setEditing(detail)}}>Edit details</button></div></aside>}
  </>
}

function Root(){const[state,set]=useState();useEffect(()=>onAuthStateChanged(auth,async user=>set({user,isAdmin:!!user&&!!(await user.getIdTokenResult(true)).claims.admin})),[]);if(!state)return <p className="boot">Loading...</p>;return state.user?<App key={state.user.uid} {...state}/>:<Login/>}
createRoot(document.getElementById('root')).render(<Root/>)
