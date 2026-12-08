const DB='studypdf-local',VERSION=1;
function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,VERSION);
    request.onupgradeneeded=()=>{
      const database=request.result;
      if(!database.objectStoreNames.contains('projects')) database.createObjectStore('projects',{keyPath:'id'});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Could not open local study storage.'));
  });
}
export async function putProject(project){
  const database=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('projects','readwrite');
    tx.objectStore('projects').put(project);
    tx.oncomplete=()=>{database.close();resolve();};
    tx.onerror=()=>{database.close();reject(tx.error||new Error('Could not save project.'));};
    tx.onabort=()=>{database.close();reject(tx.error||new Error('Project save was cancelled.'));};
  });
}
export async function getProjects(){
  const database=await openDB();
  return new Promise((resolve,reject)=>{
    const request=database.transaction('projects','readonly').objectStore('projects').getAll();
    request.onsuccess=()=>{
      const projects=Array.isArray(request.result)?request.result:[];
      projects.sort((a,b)=>(Number(b?.updated)||0)-(Number(a?.updated)||0));
      database.close();
      resolve(projects);
    };
    request.onerror=()=>{database.close();reject(request.error||new Error('Could not read saved projects.'));};
  });
}
export async function getProject(id){
  const database=await openDB();
  return new Promise((resolve,reject)=>{
    const request=database.transaction('projects','readonly').objectStore('projects').get(id);
    request.onsuccess=()=>{database.close();resolve(request.result||null);};
    request.onerror=()=>{database.close();reject(request.error||new Error('Could not open this project.'));};
  });
}
