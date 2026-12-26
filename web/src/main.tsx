import { StrictMode, useEffect, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { AdminPage } from './Admin'
import { Home } from './Home'
import { About, Ilead } from './Chapters'
import { FaqPage, Register, Store } from './Pages'
import { Footer, Header, NextStep, go, useMotion, useRoute } from './ui'
import { cameFromLink } from './shop'
import { startTracking, trackView } from './track'
import './styles.css'

const PAGES: Record<string, ComponentType> = {
  about: About,
  ilead: Ilead,
  store: Store,
  register: Register,
  faq: FaqPage,
}

function App() {
  const route = useRoute()
  useMotion(route)
  useEffect(() => {
    startTracking()
    if (cameFromLink) go('/store')
  }, [])
  useEffect(() => {
    trackView()
  }, [route])
  if (route === 'admin') return <AdminPage />
  const Page = PAGES[route] ?? Home
  return (
    <>
      <Header route={route} />
      <main key={route}>
        <Page />
        <NextStep route={route} />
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
