"use client";

import { ChevronsUpDown, LogOut, Building2, Check, UserCog } from "lucide-react";
import Link from "next/link";
import { Avatar } from "@/components/ui/misc";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOut, switchOrganization } from "@/features/auth/actions";
import type { ShellOrg, ShellUser } from "./app-shell";

export function UserMenu({ user, org, orgs }: { user: ShellUser; org: ShellOrg; orgs: ShellOrg[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2 data-[state=open]:bg-surface-2">
        <Avatar name={user.name || user.email} src={user.avatarUrl} size={28} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-medium">{user.name || user.email}</span>
          <span className="block truncate text-[11px] text-muted">{user.roleLabel}</span>
        </span>
        <ChevronsUpDown className="size-3.5 text-subtle" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href="/settings/profile">
            <UserCog /> My profile
          </Link>
        </DropdownMenuItem>
        {orgs.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Organizations</DropdownMenuLabel>
            {orgs.map((o) => (
              <DropdownMenuItem key={o.id} onSelect={() => switchOrganization(o.id)}>
                <Building2 /> <span className="flex-1 truncate">{o.name}</span>
                {o.id === org.id && <Check className="text-gold!" />}
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
