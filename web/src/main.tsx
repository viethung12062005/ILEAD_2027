import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { AdminPage } from './Admin'
import { Home } from './Home'
import { About, FaqPage, Fees, Register, Store, Venue, Vietnam } from './Pages'
import { Footer, Header, useMotion, useRoute } from './ui'
import './styles.css'

const PAGES: Record<string, ComponentType> = {
  about: About,
  venue: Venue,
  vietnam: Vietnam,
  store: Store,
  fees: Fees,
  register: Register,
  faq: FaqPage,
}

function App() {
  const route = useRoute()
  useMotion(route)
  if (route === 'admin') return <AdminPage />
  const Page = PAGES[route] ?? Home
  return (
    <>
      <Header route={route} />
      <main key={route}>
        <Page />
      </main>
      <Footer />
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
