import {createHmac} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export type NameTurn={accountId:string;contactId:string;identityVersion:number;phone:string;at:number;message:string;previous:string};
export function contactQuestions(company:string,name:string){
 return {zh:'这个号码关联的公司是 '+company+'。请问你是 '+name+' 本人吗？',
  en:'This number is linked to '+company+'. Are you '+name+'?',
  ms:'Nombor ini dikaitkan dengan '+company+'. Adakah anda '+name+'?'};
}
export function confirmsContact(previous:string,current:string,company:string,name:string){
 if(!Object.values(contactQuestions(company,name)).includes(previous.trim()))return false;
 const answer=current.trim().toLowerCase().replace(/[。.!！]+$/u,'');
 if(/^(?:是的?|对的?|没错|是我|我就是|是本人|是我本人|yes|yes[, ]+that['’]s me|yes[, ]+i am|correct|ya|betul|ya[, ]+betul)$/u.test(answer))return true;
 const self=answer.replace(/^(?:(?:是的?|对)[,， ]*)?我(?:就)?是 *|^(?:yes[, ]+)?i am |^(?:ya[, ]+)?saya /u,'');
 return self!==answer&&self===name.toLowerCase();
}

// Match the current sole contact without storing their name or granting account access.
export function contactPreference(turn:NameTurn,code:string,company:string,name:string){
 const {WHATSAPP_AUTH_DIRECTORY:dir,WHATSAPP_WEBHOOK_SECRET:secret}=process.env;
 if(!dir||!secret)return;
 const file=join(dir,'..','contact-names.sqlite');
 const hash=(fields:unknown[])=>createHmac('sha256',secret).update(JSON.stringify(fields)).digest('hex');
 const id=hash(['contact-name-v1',turn.accountId,turn.contactId]);
 const candidate=hash([id,turn.identityVersion,turn.phone,code,company,name]);
 const yes=confirmsContact(turn.previous,turn.message,company,name);
 const correction=/我不是|不是本人|认错人|認錯人|别叫我|不要叫我|请叫我|請叫我|改叫我|我不叫|叫错|忘记我的名字|\b(?:i am not|i['’]m not|wrong person|don['’]t call me|call me|saya bukan|panggil saya)\b/iu.test(turn.message)||
  (turn.previous.toLowerCase().includes(name.toLowerCase())&&/^(?:不是|不对|否|no|bukan|tidak)[。.!！]*$/iu.test(turn.message.trim()));
 if(!yes&&!correction&&!existsSync(file))return;
 const cutoff=Date.now()-60*86400000;
 const db=new DatabaseSync(file,{timeout:50});
 try{
  if((yes||correction)&&turn.at>cutoff&&turn.at<=Date.now()+60000){
   db.exec('CREATE TABLE IF NOT EXISTS names(id TEXT PRIMARY KEY,candidate TEXT,confirmed INTEGER,stamp INTEGER)');
   db.prepare('DELETE FROM names WHERE stamp<=?').run(cutoff);
   db.prepare('INSERT INTO names VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET candidate=excluded.candidate,confirmed=excluded.confirmed,stamp=excluded.stamp WHERE excluded.stamp>names.stamp OR (excluded.stamp=names.stamp AND excluded.confirmed=0)')
    .run(id,candidate,Number(yes),turn.at);
  }
  const row=db.prepare('SELECT confirmed FROM names WHERE id=? AND candidate=? AND stamp>?').get(id,candidate,cutoff);
  if(row)return row.confirmed===1?'preferred':'declined';
 }finally{db.close();}
}
