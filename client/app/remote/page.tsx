import type { Metadata } from 'next';
import { asset } from '../../lib/site';
import { Remote } from './Remote';
import '../crowd/crowd.css';
import './remote.css';

export const metadata: Metadata = { title: 'Host remote', robots: { index: false } };

export default function Page() {
  return <><script src={asset('theme.js')} /><Remote /></>;
}
