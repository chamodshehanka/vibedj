import type { Metadata } from 'next';
import { asset } from '../../lib/site';
import { Dj } from './Dj';
import './dj.css';

export const metadata: Metadata = { title: 'DJ remote', robots: { index: false } };

export default function Page() {
  return <><script src={asset('theme.js')} /><Dj /></>;
}
