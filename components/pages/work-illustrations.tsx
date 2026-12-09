import type { ReactElement } from "react";
import type { WorkIllustration } from "../../content/pages/work.ts";

/**
 * Concept illustrations for the career pages under `/work/` (#255). They are
 * drawings, not production screens; each page labels its illustration as such.
 * The accessible name describes what the drawing shows.
 */
export const WORK_ILLUSTRATIONS: Record<WorkIllustration, () => ReactElement> = {
  application: () => (
    <svg viewBox="0 0 480 210" role="img" aria-label="Illustrated application interface connected to an API and database"><rect x="15" y="12" width="270" height="182" rx="7" fill="#fafbf5" stroke="#a8b6a3" /><path d="M15 43H285" stroke="#a8b6a3" /><g fill="#7a9776"><circle cx="30" cy="28" r="3" /><circle cx="41" cy="28" r="3" /><circle cx="52" cy="28" r="3" /></g><rect x="30" y="59" width="52" height="119" rx="3" fill="#e2e9db" /><rect x="99" y="60" width="133" height="10" rx="3" fill="#355a3a" /><g fill="#e2e9db"><rect x="99" y="86" width="164" height="26" rx="3" /><rect x="99" y="122" width="164" height="26" rx="3" /></g><rect x="196" y="159" width="66" height="17" rx="3" fill="#7c9f79" /><path d="M286 104H333M381 104H420" stroke="#355a3a" strokeWidth="2" /><rect x="325" y="78" width="64" height="51" rx="5" fill="#355a3a" /><text x="357" y="108" textAnchor="middle" fill="#fff" fontFamily="monospace" fontSize="13">API</text><ellipse cx="440" cy="87" rx="21" ry="9" fill="#abc4a6" stroke="#355a3a" /><path d="M419 87v36c0 12 42 12 42 0V87" fill="#abc4a6" stroke="#355a3a" /></svg>
  ),
  quality: () => (
    <svg viewBox="0 0 480 210" role="img" aria-label="Illustration of reusable tests and organized setup documentation"><rect x="24" y="20" width="245" height="170" rx="5" fill="#f8faf3" stroke="#a8b6a3" /><text x="44" y="49" fill="#355a3a" fontSize="11" fontFamily="monospace">REGRESSION / REUSABLE FLOWS</text><g fill="#355a3a" fontFamily="monospace" fontSize="13"><text x="44" y="84">✓ Interface behavior</text><text x="44" y="116">✓ API-connected workflow</text><text x="44" y="148">✓ Application logic</text></g><rect x="290" y="43" width="164" height="147" rx="4" fill="#355a3a" /><text x="310" y="73" fill="#e5efdf" fontSize="11" fontFamily="monospace">SETUP GUIDE</text><g stroke="#b5d7b6" strokeWidth="5"><path d="M310 95H428M310 113H410M310 131H430M310 157H383" /></g></svg>
  ),
  integration: () => (
    <svg viewBox="0 0 480 210" role="img" aria-label="Structured data moves from Shortcuts through JSON to organized records"><g stroke="#6f8d71" strokeWidth="2" fill="none"><path d="M123 105H184M295 105H357" /></g><rect x="18" y="63" width="109" height="84" rx="16" fill="#355a3a" /><text x="73" y="110" fill="#fff" textAnchor="middle" fontSize="12" fontFamily="Arial">Shortcuts</text><path d="m240 43 62 62-62 62-62-62Z" fill="#b5d7b6" stroke="#355a3a" /><text x="240" y="112" textAnchor="middle" fontSize="19" fontFamily="monospace" fill="#355a3a">{"{ JSON }"}</text><rect x="354" y="52" width="110" height="106" rx="4" fill="#f8faf3" stroke="#9aaa97" /><g stroke="#b6c4ae"><path d="M354 78H464M354 105H464M354 132H464M390 78V158M427 78V158" /></g><rect x="354" y="52" width="110" height="26" fill="#355a3a" /><text x="409" y="69" fill="#fff" textAnchor="middle" fontSize="10" fontFamily="Arial">RECORDS</text></svg>
  ),
  operations: () => (
    <svg viewBox="0 0 480 210" role="img" aria-label="Business account access, files, and tasks organized around a central operations hub"><g stroke="#82907d" fill="none"><path d="M240 106 95 48M240 106 390 48M240 106 95 165M240 106 390 165" /></g><g fill="#fcfcf5" stroke="#a8b6a3"><rect x="17" y="22" width="151" height="52" rx="5" /><rect x="312" y="22" width="151" height="52" rx="5" /><rect x="17" y="139" width="151" height="52" rx="5" /><rect x="312" y="139" width="151" height="52" rx="5" /></g><g fontSize="12" fill="#355a3a" textAnchor="middle" fontFamily="Arial"><text x="92" y="53">Account access</text><text x="387" y="53">Shared files</text><text x="92" y="170">Tasks &amp; planning</text><text x="387" y="170">Staff guides</text></g><path d="m240 55 51 51-51 51-51-51Z" fill="#355a3a" /><text x="240" y="110" textAnchor="middle" fill="#fff" fontSize="11" fontFamily="Arial">HUB</text></svg>
  ),
};
