"use client";

import * as React from "react";
import { Plus, Trash2, UserPlus, Users } from "lucide-react";
import type { PaytrolGroup } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

export default function GroupsPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [groups, setGroups] = React.useState<PaytrolGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [newGroupName, setNewGroupName] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const [addingToGroup, setAddingToGroup] = React.useState<string | null>(null);
  const [memberName, setMemberName] = React.useState("");
  const [memberEmail, setMemberEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      setGroups(await api.listGroups());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load SplitEco groups.");
    } finally {
      setLoading(false);
    }
  }, [api, token]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.createGroup(newGroupName.trim());
      setGroups((prev) => [created, ...prev]);
      setNewGroupName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create SplitEco group.");
    } finally {
      setCreating(false);
    }
  };

  const handleAddMember = async (groupId: string) => {
    if (!memberName.trim() && !memberEmail.trim()) return;
    setError(null);
    try {
      const payload: { displayName?: string; email?: string } = {};
      if (memberName.trim()) payload.displayName = memberName.trim();
      if (memberEmail.trim()) payload.email = memberEmail.trim();
      const updated = await api.addGroupMember(groupId, payload);
      setGroups((prev) => prev.map((g) => (g.id === groupId ? updated : g)));
      setMemberName("");
      setMemberEmail("");
      setAddingToGroup(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add member.");
    }
  };

  const handleRemoveMember = async (groupId: string, memberSub: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this SplitEco group?`)) return;
    setError(null);
    try {
      const updated = await api.removeGroupMember(groupId, memberSub);
      setGroups((prev) => prev.map((g) => (g.id === groupId ? updated : g)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove member (they may have an unsettled balance in SplitEco).");
    }
  };

  return (
    <MobileShell>
      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Groups &amp; Riders</h1>
          <p className="text-xs text-slate-500">Live from SplitEco — add friends or carpool groups here</p>
        </header>

        <form onSubmit={handleCreateGroup} className="flex gap-2">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New SplitEco group (e.g. Office Carpool)"
            className="flex-1 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm shadow-sm"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1 rounded-2xl bg-[#166534] px-4 py-2.5 text-sm font-bold text-white shadow-sm active:scale-95 disabled:opacity-60"
          >
            <Plus className="h-4 w-4" /> New
          </button>
        </form>

        {error && <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</p>}

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-28 rounded-2xl bg-white" />
            <div className="h-28 rounded-2xl bg-white" />
          </div>
        ) : groups.length === 0 ? (
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm border border-slate-200/70">
            <Users className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-800">No SplitEco groups yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Create your first group above to start splitting fuel with friends.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <section key={group.id} className="rounded-2xl bg-white p-4 shadow-sm border border-slate-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{group.name}</h2>
                    <p className="text-xs text-slate-500">{group.members.length} members in SplitEco</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddingToGroup(addingToGroup === group.id ? null : group.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#dcfce7] px-3 py-1.5 text-xs font-semibold text-[#166534]"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> Add person
                  </button>
                </div>

                {addingToGroup === group.id && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <input
                      type="text"
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="Name"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                    <input
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="Email (optional — links their SplitEco account)"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleAddMember(group.id)}
                        className="rounded-xl bg-[#166534] px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        Add to group
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingToGroup(null)}
                        className="rounded-xl bg-white px-3.5 py-2 text-xs font-medium text-slate-600"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <ul className="divide-y divide-slate-100">
                  {group.members.map((m) => (
                    <li key={m.userId} className="flex items-center justify-between py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {m.displayName}{" "}
                          {m.isPlaceholder && (
                            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                              Guest
                            </span>
                          )}
                        </p>
                        {m.email && <p className="truncate text-xs text-slate-400">{m.email}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(group.id, m.userId, m.displayName)}
                        aria-label={`Remove ${m.displayName}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </MobileShell>
  );
}
