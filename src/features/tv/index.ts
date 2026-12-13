import { lazy } from 'react'
import { Tv } from 'lucide-react'
import type { FeatureManifest } from '../features'
const loadTvPage = () => import('./TvPage')
const TvPage = lazy(loadTvPage)

/** Shows and films from streaming sites, inside BridgeDeck's window (like the Browser tab). Kept
 *  mounted so a show keeps playing its place while another tab is open. */
export const tv: FeatureManifest = { id: 'tv', title: 'TV', icon: Tv, Page: TvPage, preload: loadTvPage, keepAlive: true }
