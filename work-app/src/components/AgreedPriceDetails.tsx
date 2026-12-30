import { agreementDisplay } from '@/lib/agreement-display'
import { euros } from '@/lib/payroll'

// Only rendered in the manager's plan, never on a delivery sheet.
export function AgreedPriceDetails({amount,note,description}:{amount:number;note:string;description?:string|null}) {
  const {rows,extras}=agreementDisplay(note,amount)
  return <div className="agreement-details">
    {rows.length>0?<div aria-label="Hinna jaotus juhi märkuse järgi">
      {rows.map(({label,amount},index)=><div className="customer-charge-row" key={index}>
        <span>{label}</span><strong>{euros(amount)}</strong>
      </div>)}
    </div>:<>
      {description&&<div className="agreement-description">{description}</div>}
      <small>{note.includes('€')?'Kontrolli juhi märkust. Hinnajaotust ei saanud kokkuleppehinnaga kokku viia.':'Kogu töö hind on kokku lepitud ühe summana.'}</small>
    </>}
    {extras&&<div className="agreement-extras">{extras}</div>}
    <div className="customer-agreement"><strong>Kontrolli saatelehe summat.</strong> Äpp arvutab selle eraldi ja kokkuleppehind ei kandu automaatselt üle.</div>
  </div>
}
