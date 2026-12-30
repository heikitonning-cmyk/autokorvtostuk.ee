'use client'
import {useState,type ReactNode} from 'react'
import {wazeLaunchUrl} from '@/lib/job-stops'

/** Native app handoff inside the original tap, without opening a blank tab. */
export function WazeLink({url,children,className='button secondary'}:{url:string;children:ReactNode;className?:string}){
  const [fallback,setFallback]=useState(false)
  return <div className="stack">
    <a className={className} href={url} target="_blank" rel="noreferrer" onClick={event=>{
      const launch=wazeLaunchUrl(url,navigator.userAgent)
      if(launch===url)return
      event.preventDefault()
      setFallback(true)
      try{window.location.assign(launch)}catch{/* The web fallback remains visible. */}
    }}>{children}</a>
    {fallback&&<a className="text-button" href={url} target="_blank" rel="noreferrer">Waze veebis</a>}
  </div>
}
