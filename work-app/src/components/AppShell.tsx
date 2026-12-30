import Link from 'next/link'
import type { ReactNode } from 'react'
import type { AppUser } from '@/lib/domain'
import type { AppView } from '@/lib/auth'

const icons={plan:'M4 6h16M4 12h16M4 18h10',time:'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18',invoice:'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',more:'M5 12h.01M12 12h.01M19 12h.01'}
function Icon({name}:{name:keyof typeof icons}) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name==='more'?3:2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>
}
export function AppShell({ user, view, children }: { user: AppUser; view: AppView; children: ReactNode }) {
  const managerAccount = user.role === 'manager'
  const managerView = managerAccount && view === 'manager'
  return (
    <div className="app-shell">
      <header className="app-header">
        <Link className="app-brand" href={managerView ? '/manager' : '/operator'}><span>EK</span><strong>Euro Kapital</strong></Link>
        {managerAccount && <div className="segmented" style={{ background: '#344054' }} aria-label="Vaate valik">
          <Link href="/manager" className={view === 'manager' ? 'active' : ''} style={view === 'manager' ? { color: '#111827' } : undefined}>Juht</Link>
          <Link href="/operator" className={view === 'worker' ? 'active' : ''} style={view === 'worker' ? { color: '#111827' } : undefined}>Kasutaja</Link>
        </div>}
        <div className="user-chip"><span>{user.name}</span><a href="/logout">Välju</a></div>
      </header>
      <main className="app-main">{children}</main>
      <nav className={`bottom-nav${managerView ? ' manager-nav' : ''}`} aria-label="Rakenduse navigatsioon">
        {managerView ? <>
          <Link href="/manager"><Icon name="plan"/>Tööplaan</Link>
          <Link href="/manager/time"><Icon name="time"/>Tunnid</Link>
          <Link href="/manager/invoices"><Icon name="invoice"/>Arved</Link>
          <Link className="manager-nav-desktop" href="/manager/customers">Kliendid</Link>
          <Link className="manager-nav-desktop" href="/manager/users">Kasutajad</Link>
          <Link className="manager-nav-desktop" href="/manager/settings">Seaded</Link>
          <details className="manager-nav-more"><summary><Icon name="more"/>Veel</summary><div><Link href="/manager/customers">Kliendid</Link><Link href="/manager/users">Kasutajad</Link><Link href="/manager/settings">Seaded</Link></div></details>
        </> : <>
          <Link href="/operator"><Icon name="plan"/>Tööd</Link>
        </>}
      </nav>
    </div>
  )
}
