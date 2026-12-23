import {useState} from "react";
import type {EvidenceSnapshotV3} from "../../../../packages/product-knowledge/src/contracts.js";
import type {WorkspaceLocale} from "../workspace-locale.js";

const copy={
  en:{title:"Inventory reply evidence",employee:"Employee only",open:"View inventory reply evidence",close:"Hide inventory reply evidence",source:"Source: AutoCount",
    snapshot:"Saved query evidence; opening this panel does not run a new stock query.",time:"Query time",unknown:"Quantity is unknown; this is not confirmed zero stock.",more:"More matches exist. Refine the product selection.",
    resolved:"Recorded stock",not_found:"No matching stock record",candidates:"Choose a product",clarify:"Choose a product",
    invalid_identity:"Product mapping or unit mismatch",invalid_stock:"Stock values failed verification",stale_stock:"Stock evidence is out of date",source_unavailable:"Source temporarily unavailable",unsafe_public_text:"Product display information needs review",
    identityHelp:"Check the confirmed product identity and stock unit before replying with a quantity.",stockHelp:"Verify current stock values before sending a quantity.",selectionHelp:"Confirm the product or choose from the current candidates.",sourceHelp:"The source could not provide verified data. Its stock quantity is unknown."},
  zh:{title:"库存回答依据",employee:"仅供员工查看",open:"查看库存回答依据",close:"收起库存回答依据",source:"来源：AutoCount",
    snapshot:"这里展示已保存的查询证据，展开不会重新查询库存。",time:"查询时间",unknown:"数量未知，不表示已确认零库存。",more:"还有其他匹配项，请缩小产品选择范围。",
    resolved:"已记录的库存数量",not_found:"未匹配到库存记录",candidates:"需要确认具体产品",clarify:"需要确认具体产品",
    invalid_identity:"产品对应关系或单位不一致",invalid_stock:"库存数值未通过核验",stale_stock:"库存证据已过期",source_unavailable:"数据来源暂时不可用",unsafe_public_text:"产品展示资料需要审核",
    identityHelp:"请先核对已确认的产品身份和库存单位，再回复数量。",stockHelp:"请核实当前库存数值后再发送数量。",selectionHelp:"请确认产品，或从本轮候选中选择。",sourceHelp:"来源未能提供有效数据，不能据此确定库存数量。"},
  ms:{title:"Bukti jawapan stok",employee:"Untuk kakitangan sahaja",open:"Lihat bukti jawapan stok",close:"Sembunyikan bukti jawapan stok",source:"Sumber: AutoCount",
    snapshot:"Bukti pertanyaan yang disimpan; membuka panel ini tidak menyemak stok semula.",time:"Masa pertanyaan",unknown:"Kuantiti tidak diketahui; ini bukan pengesahan stok sifar.",more:"Terdapat lagi padanan. Perincikan pilihan produk.",
    resolved:"Stok yang direkodkan",not_found:"Rekod stok sepadan tidak ditemui",candidates:"Pilih produk yang dimaksudkan",clarify:"Pilih produk yang dimaksudkan",
    invalid_identity:"Pemetaan produk atau unit tidak sepadan",invalid_stock:"Nilai stok gagal disahkan",stale_stock:"Bukti stok sudah luput",source_unavailable:"Sumber tidak tersedia buat sementara",unsafe_public_text:"Maklumat paparan produk perlu disemak",
    identityHelp:"Semak identiti produk dan unit stok yang disahkan sebelum memberikan kuantiti.",stockHelp:"Sahkan nilai stok semasa sebelum menghantar kuantiti.",selectionHelp:"Sahkan produk atau pilih daripada calon semasa.",sourceHelp:"Sumber tidak dapat memberikan data yang disahkan. Kuantiti stok tidak diketahui."},
} as const;

export function InventoryReplyEvidencePanel(props:{readonly evidence:EvidenceSnapshotV3;readonly locale:WorkspaceLocale}) {
  const [open,setOpen]=useState(false),text=copy[props.locale];
  return <section className="public-evidence-panel" aria-label={text.title}>
    <div className="detail-heading-row">
      <div><p className="eyebrow">{text.employee}</p><h3>{text.title}</h3></div>
      <button type="button" className="secondary-button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?text.close:text.open}</button>
    </div>
    {open?<div>
      <p>{text.source}</p><p>{text.snapshot}</p>
      {props.evidence.results.map((result,index)=><article key={index}>
        <h4>{text[result.kind==="unavailable"?result.reason:result.kind]}</h4>
        {result.kind==="resolved"?<><p className="literal-text">{result.product.productName}</p><p>{result.total} {result.product.unit}</p></>:null}
        {result.kind==="not_found"?<p>{text.unknown}</p>:null}
        {result.kind==="candidates"?<><ol>{result.candidates.map((product,i)=><li key={i} className="literal-text">{product.productName}</li>)}</ol>{result.hasMore?<p>{text.more}</p>:null}</>:null}
        {result.kind==="clarify"||result.kind==="candidates"?<p>{text.selectionHelp}</p>:null}
        {result.kind==="unavailable"?<p>{result.reason==="invalid_identity"?text.identityHelp:result.reason==="source_unavailable"?text.sourceHelp:text.stockHelp}</p>:null}
        <p>{text.time}: <time dateTime={result.kind==="resolved"?result.queriedAt:result.observedAt}>{new Intl.DateTimeFormat(props.locale==="zh"?"zh-MY":props.locale==="ms"?"ms-MY":"en-MY",{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium",timeStyle:"short"}).format(new Date(result.kind==="resolved"?result.queriedAt:result.observedAt))}</time></p>
      </article>)}
    </div>:null}
  </section>;
}
