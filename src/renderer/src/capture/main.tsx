import { createRoot } from 'react-dom/client'

import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import '../styles/global.css'
import './capture.css'

import { CaptureApp } from './CaptureApp'

createRoot(document.getElementById('root')!).render(<CaptureApp />)
