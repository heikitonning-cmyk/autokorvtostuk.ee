type Item = {label:string;amount:number}

function cents(value:string) {
  const [whole,fraction='']=value.split(/[,.]/)
  return Number(whole)*100+Number(fraction.padEnd(2,'0'))
}

// A manager note is only a display hint. Never use these rows to price a job or a sheet.
export function agreementDisplay(note:string,total:number):{rows:Item[];extras:string} {
  const extras=note.match(/(?:^|[.!?]\s+|\n)\s*(Lisatööd\b.*?(?:[.!?](?=\s|$)|$))/imu)?.[1]??''
  const empty={rows:[],extras}
  const rows:Item[]=[]
  // Existing quotes can have a single explicit total followed by a sum in brackets.
  const sums=[...note.matchAll(/(?:^|[\s:])(\d{1,7}(?:[.,]\d{1,2})?)\s*€\s*\(([^()\n]+)\)/g)]
  if(sums.length) {
    if(sums.length!==1||cents(sums[0][1])!==total) return empty
    for(const part of sums[0][2].split('+')) {
      const match=part.trim().match(/^(\d{1,7}(?:[.,]\d{1,2})?)\s*€\s+([^/€\s][^€]*)$/)
      if(!match) return empty
      rows.push({label:match[2],amount:cents(match[1])})
    }
  } else {
    // A manager can also give one labelled amount per line.
    for(const line of note.split('\n')) {
      const text=line.trim()
      if(!text.includes('€')||text===extras) continue
      const match=text.match(/^([^€\n]{1,140}?)\s+(\d{1,7}(?:[.,]\d{1,2})?)\s*€$/)
      if(!match||/^(?:kokku|summa|hind|lisatööd)\b/i.test(match[1])||/[\d+-]$/.test(match[1])) return empty
      rows.push({label:match[1].trim(),amount:cents(match[2])})
    }
  }
  return rows.reduce((sum,row)=>sum+row.amount,0)===total?{rows,extras}:empty
}
