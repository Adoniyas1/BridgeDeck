import { lazy } from 'react'
import { Files } from 'lucide-react'
import type { FeatureManifest } from '../features'
import FilesSettings from './FilesSettings'
import { FilesBackground } from './state'
// Sending files and the synced folders, on one page.
const loadFilesPage = () => import('./FilesAndSync')
const FilesPage = lazy(loadFilesPage)

export const files: FeatureManifest = { id: 'files', title: 'Files', icon: Files, Page: FilesPage, preload: loadFilesPage, Background: FilesBackground, Settings: FilesSettings, settingsOrder: 30 }
