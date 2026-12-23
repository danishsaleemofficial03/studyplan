import { useEffect, useState } from 'react'
import { collection } from 'firebase/firestore'
import { auth, db } from './firebase'
import { useLive } from './main'

const API_URL=(import.meta.env.VITE_API_URL||'http://localhost:4000').replace(/\/$/,'')
async function call(path, options={}) {
  const response=await fetch(API_URL+'/api'+path,{
    ...options,
    headers:{Authorization:'Bearer '+await auth.currentUser.getIdToken(),'Content-Type':'application/json',...options.headers}
  })
  if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.error||'Server unavailable')}
  return response.json()
}

export default function Admin({ courses }) {
  const [users,setUsers]=useState([]),[summary,setSummary]=useState({tasks:0,completed:0,pending:0}),[audit,setAudit]=useState([])
  const [settings,setSettings]=useState({maintenanceMode:false,inviteEnabled:true,defaultPriority:'Medium'})
  const [tab,setTab]=useState('Users')
  const [loading,setLoading]=useState(true),[error,setError]=useState('')
  const liveCourses=useLive(()=>collection(db,'courses'),'admin-courses')

  async function refresh(){
    setLoading(true);setError('')
    try {
      const [nextUsers,nextSummary,nextAudit,nextSettings]=await Promise.all([call('/users'),call('/admin/summary'),call('/audit'),call('/settings')])
      setUsers(nextUsers);setSummary(nextSummary);setAudit(nextAudit);setSettings(nextSettings)
    } catch(e){setError(e.message)}
    finally{setLoading(false)}
  }
  useEffect(()=>{refresh()},[])

  async function changeUser(uid,body){try{await call('/users/'+uid,{method:'PATCH',body:JSON.stringify(body)});await refresh()}catch(e){alert(e.message)}}
  async function addCourse(e){
    e.preventDefault()
    const body=Object.fromEntries(new FormData(e.target))
    try{await call('/courses',{method:'POST',body:JSON.stringify(body)});e.target.reset();await refresh()}catch(e){alert(e.message)}
  }
  async function deleteCourse(id){
    if(!confirm('Delete this course?'))return
    try{await call('/courses/'+id,{method:'DELETE'});await refresh()}catch(e){alert(e.message)}
  }
  async function inviteUser(e){
    e.preventDefault()
    const body=Object.fromEntries(new FormData(e.target))
    body.admin=body.admin==='on'
    try{await call('/users/invite',{method:'POST',body:JSON.stringify(body)});e.target.reset();await refresh()}catch(e){alert(e.message)}
  }
  async function saveSettings(e){
    e.preventDefault()
    const form=Object.fromEntries(new FormData(e.target))
    const body={maintenanceMode:form.maintenanceMode==='on',inviteEnabled:form.inviteEnabled==='on',defaultPriority:form.defaultPriority}
    try{await call('/settings',{method:'PUT',body:JSON.stringify(body)});await refresh()}catch(e){alert(e.message)}
  }
  async function editCourse(c){
    const code=prompt('Course code',c.code),name=prompt('Course name',c.name)
    if(!code||!name)return
    try{await call('/courses/'+c.id,{method:'PUT',body:JSON.stringify({code,name})});await refresh()}catch(e){alert(e.message)}
  }

  if(loading)return <div className="card loading">Loading...</div>
  if(error)return <div className="card error"><h3>Admin data unavailable</h3><p>{error}</p><button className="primary" onClick={refresh}>Retry</button></div>
  return <>
    <div className="page-heading"><div><h1>Admin Console</h1><p>RBAC and system management</p></div></div>
    <section className="stats">{[['Users',users.length],['Courses',liveCourses.length],['Tasks',summary.tasks],['Completed',summary.completed],['Pending',summary.pending]].map(([l,v])=><div className="card" key={l}><small>{l}</small><b>{v}</b></div>)}</section>
    <div className="view-switch admin-tabs">{['Users','Courses','Settings','Audit'].map(v=><button key={v} className={tab===v?'active':''} onClick={()=>setTab(v)}>{v}</button>)}</div>
    {tab==='Users'&&<section className="admin-grid">
      <div className="card scroll"><h3>Users</h3><form className="row invite-form" onSubmit={inviteUser}><input name="name" placeholder="Name"/><input name="email" type="email" placeholder="Email" required/><label><input name="admin" type="checkbox"/> Admin</label><button className="primary">Invite</button></form><table><tbody>{users.map(u=><tr key={u.uid}>
        <td><b>{u.name||u.email}</b><br/><small>{u.email}</small></td><td><span className={'chip '+(u.admin?'High':'')}>{u.admin?'Admin':'Student'}</span></td>
        <td>{u.uid!==auth.currentUser.uid&&<><button onClick={()=>changeUser(u.uid,{admin:!u.admin})}>{u.admin?'Remove admin':'Make admin'}</button><button onClick={()=>changeUser(u.uid,{disabled:!u.disabled})}>{u.disabled?'Enable':'Disable'}</button></>}</td>
      </tr>)}</tbody></table></div>
    </section>}
    {tab==='Courses'&&<div className="card"><h3>Course catalog</h3><form className="row course-form" onSubmit={addCourse}><input name="code" placeholder="Code, e.g. CS-301" required/><input name="name" placeholder="Course name" required/><button className="primary">Add course</button></form>
      {liveCourses.map(c=><p className="row course-row" key={c.id}><span><b>{c.code}</b> {c.name}</span><span><button onClick={()=>editCourse(c)}>Edit</button><button className="danger" onClick={()=>deleteCourse(c.id)}>Delete</button></span></p>)}</div>}
    {tab==='Settings'&&<form className="card settings" onSubmit={saveSettings}><h3>Platform settings</h3><label><input name="maintenanceMode" type="checkbox" defaultChecked={settings.maintenanceMode}/> Maintenance mode</label><label><input name="inviteEnabled" type="checkbox" defaultChecked={settings.inviteEnabled}/> Allow invitations</label><label>Default priority<select name="defaultPriority" defaultValue={settings.defaultPriority}><option>High</option><option>Medium</option><option>Low</option></select></label><button className="primary">Save settings</button></form>}
    {tab==='Audit'&&<div className="card audit"><h3>Audit log</h3>{audit.length===0?<p>No admin actions yet.</p>:audit.map(a=><div className="audit-row" key={a.id}><b>{a.action}</b><small>{new Date(a.createdAt).toLocaleString()}</small></div>)}</div>}
  </>
}
