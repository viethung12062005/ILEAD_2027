import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Home } from './Home'
import { Footer, Header, useMotion, useRoute } from './ui'
import './styles.css'

function App() {
  const route = useRoute()
  useMotion(route)
  return (
    <>
      <Header route={route} />
      <main key={route}>
        <Home />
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
