// Short lived, per tenant aggregate cache. Never cache user-specific case lists.
const entries=new Map<string,{expires:number;value:Promise<unknown>}>();
export function tenantAggregate<T>(tenant:string,name:string,load:()=>Promise<T>):Promise<T> {
 const key=tenant+':'+name, now=Date.now(), existing=entries.get(key);
 if(existing&&existing.expires>now)return existing.value as Promise<T>;
 if(entries.size>=200)entries.delete(entries.keys().next().value!);
 const value=load().catch(error=>{entries.delete(key);throw error;});
 entries.set(key,{expires:now+15000,value});return value;
}
export function invalidateTenantAggregate(tenant:string,names?:string[]) {
 if(!names){
  const prefix=tenant+':';
  for(const key of entries.keys()) if(key.startsWith(prefix)) entries.delete(key);
  return;
 }
 for(const name of names) entries.delete(tenant+':'+name);
}
