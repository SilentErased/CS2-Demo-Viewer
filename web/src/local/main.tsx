import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/global.css'
import '../site/tokens.css'
import '../site/prerender.css'
import './local.css'
import ErrorBoundary from '../components/ErrorBoundary'
import DemoView from '../views/DemoView'

const match_id = location.pathname.match(/^\/match\/([a-zA-Z0-9_-]{1,96})\/?$/)?.[1]
if (match_id) {
  document.documentElement.dataset.companion = ''
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary><DemoView demoId={match_id} companion /></ErrorBoundary>
  )
}
