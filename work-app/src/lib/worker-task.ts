/** Old bookings mixed work instructions with generated pricing paragraphs. */
export function workerTask(description:string|null|undefined):string {
 return (description??'').replace(/\\r\\n|\\n/g,'\n').split(/\r?\n|(?<=[.!?;])\s+/)
 .map(part=>part.trim())
 .filter(part=>part && !/€|\b\d+(?:[.,]\d+)?\s*euro(?:t)?\b|https?:\/\/mail\.google\.com|^Kirjavahetus:|^(?:Hind on|Lõplik maksumus|Arveldus|Käibemaks|Kokkulepitud arvestus|Kokkulepe:|Lisatöömeeste sõidutasu|Kuvatud eeldatav hind)/i.test(part))
 .join('\n')
}
