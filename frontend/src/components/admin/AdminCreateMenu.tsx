import { Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { AdminRoleCapabilities, AdminTabKey } from '../../utils/adminRoles';

interface AdminCreateMenuProps {
  allowedTabs: AdminTabKey[];
  capabilities: AdminRoleCapabilities;
  onOpenTab: (tab: AdminTabKey) => void;
}

interface MenuItem {
  id: string;
  label: string;
  tab: AdminTabKey;
}

export function AdminCreateMenu({ allowedTabs, capabilities, onOpenTab }: AdminCreateMenuProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const items: MenuItem[] = [];
  if (capabilities.canCreateOfflineBookings && allowedTabs.includes('offline')) {
    items.push({ id: 'new-booking', label: 'New booking', tab: 'offline' });
  }
  if (capabilities.canManageBatches && allowedTabs.includes('batches')) {
    items.push({ id: 'new-batch', label: 'New batch', tab: 'batches' });
  }
  if (capabilities.canManageExpenses && allowedTabs.includes('batches')) {
    items.push({ id: 'log-expense', label: 'Log expense', tab: 'batches' });
  }
  if (allowedTabs.includes('tasks')) {
    items.push({ id: 'new-task', label: 'New task', tab: 'tasks' });
  }

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Create"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[40px] md:min-w-0 items-center justify-center gap-1.5 rounded-full bg-admin-green-700 px-3 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-green-600"
      >
        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Create</span>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Create actions"
          className="absolute right-0 z-40 mt-2 w-48 rounded-xl border border-admin-gray-200 bg-white p-1.5 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenTab(item.tab);
                buttonRef.current?.focus();
              }}
              className="flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm font-medium text-admin-gray-800 hover:bg-admin-green-50 hover:text-admin-green-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
