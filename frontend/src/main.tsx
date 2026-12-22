import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyTierToDocument, detectUiTier } from './uiTier.ts'

// 首帧前标好设备形态（phone / tablet / desktop），避免布局闪烁
applyTierToDocument(detectUiTier());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
