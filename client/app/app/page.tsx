import type { Metadata } from 'next';
import { asset } from '../../lib/site';
import { Console } from './Console';
import './console.css';

export const metadata: Metadata = { title: 'VibeDJ 3D console' };

export default function Page() {
  // theme.js comes from the vibedj server and names the chosen theme. It must run before the engine.
  return <><script src={asset('theme.js')} /><Console /></>;
}
