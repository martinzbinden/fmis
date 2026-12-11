// Verweis des Erweiterungspunkts «Auslauf von aussen» (Store.auslaufVonAussen, docs/einbettung.md): ein Pfad mit «/» am Anfang
// ist eine Route der App (Router-Link, ohne Neuladen), alles andere ein normaler Link.
import type { MouseEventHandler } from 'react'
import { Link } from '../fmis/router'
import type { AuslaufVonAussen } from '../types'

export default function AussenLink({ link, className, role, onClick }: { link: NonNullable<AuslaufVonAussen['link']>; className?: string; role?: string; onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  return link.href.startsWith('/') ? (
    <Link to={link.href} className={className} role={role} onClick={onClick}>
      {link.text}
    </Link>
  ) : (
    <a href={link.href} className={className} role={role} onClick={onClick}>
      {link.text}
    </a>
  )
}
