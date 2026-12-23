import sql from "mssql";
import {parsePhoneNumberFromString} from "libphonenumber-js/max";
import {z} from "zod";
import type {AutoCountSqlConfig} from "../../config/src/autocount-sql-config.js";
import {probeAutoCountSql,AutoCountSqlProbeError} from "../../query-layer/src/autocount-sql-probe.js";
import type {MssqlDriverBoundary} from "../../query-layer/src/mssql-source-executor.js";
import type {LookupFailure,PhoneResolution,VerifiedCustomerHit} from "./contracts.js";
import {normalizeErpPhone} from "./phone.js";

export interface CustomerIdentitySource {
  initialize():Promise<void>;
  findByPhone(phone:PhoneResolution):Promise<{hits:readonly VerifiedCustomerHit[];complete:boolean}>;
  close():Promise<void>;
}
export class CustomerIdentityLookupError extends Error {
  constructor(readonly category:LookupFailure){super(`Customer identity lookup failed: ${category}`);}
}
const rowSchema=z.object({debtorKey:z.string().regex(/^[1-9]\d{0,18}$/),accNo:z.string().min(1).max(128),
  field:z.enum(["Phone1","Phone2","Mobile","MobilePhone","DirectPhone"]),rawPhone:z.string().max(100),
  isActive:z.enum(["T","F"]),isCashSale:z.boolean(),modifiedAt:z.union([z.date(),z.iso.datetime({offset:true})])}).strict();
const defaultBoundary:MssqlDriverBoundary={createPool(config){const pool=new sql.ConnectionPool(config);pool.on("error",()=>undefined);return pool;}};
// This private SQL is never accepted from a caller or exposed as a model tool.
const PHONE_SQL=`WITH phones AS (
 SELECT CONVERT(varchar(20), d.[AutoKey]) AS debtorKey, d.[AccNo] AS accNo,
   v.field, v.rawPhone, d.[IsActive] AS isActive,
   CAST(CASE WHEN d.[IsCashSaleDebtor]='T' THEN 1 WHEN d.[IsCashSaleDebtor]='F' THEN 0 ELSE NULL END AS bit) AS isCashSale,
   d.[LastModified] AS modifiedAt, 0 AS source, d.[AutoKey] AS sourceKey
 FROM [dbo].[Debtor] AS d
 CROSS APPLY (VALUES (N'Phone1',d.[Phone1]),(N'Phone2',d.[Phone2]),(N'Mobile',d.[Mobile])) AS v(field,rawPhone)
 UNION ALL
 SELECT CONVERT(varchar(20), d.[AutoKey]), d.[AccNo], v.field, v.rawPhone, d.[IsActive],
   CAST(CASE WHEN d.[IsCashSaleDebtor]='T' THEN 1 WHEN d.[IsCashSaleDebtor]='F' THEN 0 ELSE NULL END AS bit), d.[LastModified], 1, c.[AutoKey]
 FROM [dbo].[Contact] AS c INNER JOIN [dbo].[Debtor] AS d ON d.[AccNo]=c.[AccNo]
 CROSS APPLY (VALUES (N'MobilePhone',c.[MobilePhone]),(N'DirectPhone',c.[DirectPhone])) AS v(field,rawPhone)
)
SELECT TOP (51) debtorKey, accNo, field, rawPhone, isActive, isCashSale, modifiedAt FROM phones
WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(rawPhone,N' ',N''),N'-',N''),N'(',N''),N')',N''),N'.',N''),N'+',N''),NCHAR(9),N''),NCHAR(160),N'') IN (@p0,@p1,@p2)
ORDER BY CONVERT(bigint,debtorKey), source, field, sourceKey;`;

function safeError(error:unknown):CustomerIdentityLookupError {
  if(error instanceof CustomerIdentityLookupError) return error;
  if(error instanceof AutoCountSqlProbeError){return new CustomerIdentityLookupError(error.category==="query_timeout"?"query_timeout":error.category==="permission_denied" || error.category==="read_only_gate_failed"?"permission_denied":"source_unavailable");}
  const code=(error as {code?:unknown})?.code;
  return new CustomerIdentityLookupError(code==="ETIMEOUT"||code==="ECANCEL"?"query_timeout":code==="EREQUEST"?"permission_denied":"source_unavailable");
}
async function deadline<T>(operation:Promise<T>,ms:number,cancel:()=>void):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {return await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{try{cancel();}finally{reject(new CustomerIdentityLookupError("query_timeout"));}},ms);})]);}
  finally {clearTimeout(timer);}
}

export function createAutoCountCustomerIdentitySource(options:{config:AutoCountSqlConfig;boundary?:MssqlDriverBoundary;probe?:typeof probeAutoCountSql;now:()=>Date}):CustomerIdentitySource {
  let pool:ReturnType<MssqlDriverBoundary["createPool"]>|null=null;
  let starting:Promise<void>|null=null;
  let closed=false;
  const requests=new Set<ReturnType<ReturnType<MssqlDriverBoundary["createPool"]>["request"]>>();
  async function initialize(){
    if(closed) throw new CustomerIdentityLookupError("source_unavailable");
    if(starting) return starting;
    starting=(async()=>{
      if(options.config.database!=="SAMPLE_SANDBOXMSB") throw new CustomerIdentityLookupError("permission_denied");
      const gate=await (options.probe??probeAutoCountSql)(options.config);
      if(!gate.databaseBound||!gate.readOnlyGate||!gate.otherUserDatabasesIsolated) throw new CustomerIdentityLookupError("permission_denied");
      if(closed) throw new CustomerIdentityLookupError("source_unavailable");
      const config=options.config;
      pool=(options.boundary??defaultBoundary).createPool({server:config.server,database:config.database,user:config.user,password:config.password,
        connectionTimeout:8000,requestTimeout:10000,pool:{max:2,min:0},
        options:{encrypt:config.encrypt,trustServerCertificate:config.trustServerCertificate,enableArithAbort:true,...(config.instanceName===undefined?{}:{instanceName:config.instanceName})},
        ...(config.port===undefined?{}:{port:config.port})});
      await deadline(pool.connect(),8000,()=>{void pool?.close().catch(()=>undefined);});
    })().catch(async error=>{const failed=pool;pool=null;starting=null;await failed?.close().catch(()=>undefined);throw safeError(error);});
    return starting;
  }
  return {
    initialize,
    async findByPhone(phone){
      if(phone.state==="pending") return {hits:[],complete:true};
      const parsed=parsePhoneNumberFromString(phone.e164,{extract:false});
      if(!parsed?.isValid() || parsed.number!==phone.e164) throw new CustomerIdentityLookupError("malformed_source_result");
      await initialize();
      if(closed || !pool) throw new CustomerIdentityLookupError("source_unavailable");
      const request=pool.request();requests.add(request);
      const digits=phone.e164.slice(1);
      const values=[digits,`00${digits}`,parsed.country==="MY"?`0${parsed.nationalNumber}`:digits];
      values.forEach((value,index)=>request.input(`p${index}`,sql.NVarChar(32),value));
      try {
        const result=await deadline(request.query(PHONE_SQL),10000,()=>request.cancel());
        const rows=z.array(rowSchema).max(51).safeParse(result.recordset);
        if(!rows.success) throw new CustomerIdentityLookupError("malformed_source_result");
        const hits:VerifiedCustomerHit[]=[];
        for(const row of rows.data.slice(0,50)){
          const normalized=normalizeErpPhone(row.rawPhone);
          if(normalized.kind!=="valid"||normalized.e164!==phone.e164) continue;
          hits.push({debtorKey:row.debtorKey,accNo:row.accNo,field:row.field,strength:normalized.strength,isActive:row.isActive,isCashSale:row.isCashSale,
            modifiedAt:row.modifiedAt instanceof Date?row.modifiedAt.toISOString():row.modifiedAt});
        }
        return {hits,complete:rows.data.length<=50&&hits.length===rows.data.length};
      } catch(error){throw safeError(error);} finally {requests.delete(request);}
    },
    async close(){closed=true;for(const request of requests){try{request.cancel();}catch{}}await starting?.catch(()=>undefined);await pool?.close().catch(()=>undefined);pool=null;},
  };
}
