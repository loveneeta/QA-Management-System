import pg from 'pg';
import { GOVERNANCE_DDL } from './governance_schema';
async function main(){
 if(!process.env.DATABASE_ADMIN_URL) throw new Error('DATABASE_ADMIN_URL is required.');
 const client=new pg.Client({connectionString:process.env.DATABASE_ADMIN_URL});
 await client.connect();
 try {await client.query('BEGIN');await client.query(GOVERNANCE_DDL);await client.query('COMMIT');}
 catch(error){await client.query('ROLLBACK');throw error;}
 finally {await client.end();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
