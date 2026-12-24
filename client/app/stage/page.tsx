import type { Metadata } from 'next';
import { asset } from '../../lib/site';
import { Stage } from './Stage';
import './stage.css';

export const metadata: Metadata = { title: 'VibeDJ stage' };

export default function Page() {
  return <><script src={asset('theme.js')} /><Stage /></>;
}
