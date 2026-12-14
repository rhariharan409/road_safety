'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Navigation,
  Radio,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { useClearwaySync } from '@/lib/useClearwaySync';

const NAV_ITEMS = [
  { href: '/sim', label: 'Simulator', icon: Activity },
  { href: '/control', label: 'Control Room', icon: ShieldAlert },
  { href: '/drive', label: 'Driver View', icon: Navigation },
  { href: '/results', label: 'Batch Results', icon: BarChart3 },
];

export function TopNav() {
  const pathname = usePathname();
  const { status, incidents, ready } = useClearwaySync();

  const activeCount = incidents.filter(
    (i) => i.status === 'Active' || i.status === 'Dispatched'
  ).length;

  const statusLabel = !ready
    ? 'Initializing'
    : status === 'supabase-realtime'
      ? 'Supabase Realtime'
      : status === 'local-channel'
        ? 'Local Sync (Demo)'
        : status === 'offline'
          ? 'Offline Mode'
          : status === 'error'
            ? 'Sync Error'
            : 'Connecting';

  return (
    <header className="sticky top-0 z-40 border-b border-[#262A30] bg-[#111315] text-[#F6F7F8]">
      <div className="mx-auto flex h-12 max-w-[1600px] items-center justify-between px-4">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-[#F6F7F8]"
          >
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#2563EB]" />
            <span>CLEARWAY</span>
            <span className="hidden rounded-[4px] border border-[#262A30] bg-[#1A1D21] px-1.5 py-0.5 text-[11px] font-medium text-[#9CA3AF] sm:inline-block">
              OPS
            </span>
          </Link>

          <nav className="flex items-center gap-1" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-[4px] px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#9CA3AF] hover:bg-[#1A1D21] hover:text-[#F6F7F8]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{item.label}</span>
                  <span className="md:hidden">{item.label.split(' ')[0]}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {activeCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DC2626]/40 bg-[#DC2626]/15 px-2 py-1 font-medium tabular-nums text-[#FCA5A5]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" />
              {activeCount} active
            </span>
          )}

          <span
            className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[11px] font-medium ${
              status === 'offline' || status === 'error'
                ? 'border-[#D97706]/40 bg-[#D97706]/10 text-[#FCD34D]'
                : 'border-[#262A30] bg-[#1A1D21] text-[#D1D5DB]'
            }`}
          >
            {status === 'offline' ? (
              <WifiOff className="h-3 w-3" />
            ) : (
              <Radio className="h-3 w-3 text-[#2563EB]" />
            )}
            <span className="hidden sm:inline">{statusLabel}</span>
          </span>
        </div>
      </div>
    </header>
  );
}
