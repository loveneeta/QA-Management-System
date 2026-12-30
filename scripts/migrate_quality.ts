import pg from 'pg';
import { QUALITY_DDL } from './quality_schema';
async function main(){
 const url=process.env.DATABASE_ADMIN_URL;
 if(!url) throw new Error('DATABASE_ADMIN_URL required');
 const client=new pg.Client({connectionString:url});
 await client.connect();
 try { await client.query('BEGIN'); await client.query(QUALITY_DDL); await client.query('COMMIT'); }
 catch(e){await client.query('ROLLBACK'); throw e;} finally {await client.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
