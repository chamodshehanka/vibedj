import type { Metadata } from 'next';
import { asset } from '../../lib/site';
import { Vote } from './Vote';
import './crowd.css';

export const metadata: Metadata = { title: 'Vote on the vibe' };

export default function Page() {
  return <><script src={asset('theme.js')} /><Vote /></>;
}
