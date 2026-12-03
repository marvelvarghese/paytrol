"use client";

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { PaytrolGroup } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

export default function GroupsPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [allGroups, setAllGroups] = React.useState<PaytrolGroup[]>(() => cachedGroups?.groups ?? []);
  const [trackedIds, setTrackedIds] = React.useState<Set<string>>(() => new Set(cachedGroups?.trackedIds ?? []));
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(() => cachedGroups === null);

  const [importOpen, setImportOpen] = React.useState(false);
  const [importSearch, setImportSearch] = React.useState("");
  const [importingId, setImportingId] = React.useState<string | null>(null);

  const [newGroupName, setNewGroupName] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const [addingToGroup, setAddingToGroup] = React.useState<string | null>(null);
  const [memberName, setMemberName] = React.useState("");
  const [memberEmail, setMemberEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!token) return;
    if (!readPaytrolCache(token, "allGroups")) setLoading(true);
    setError(null);
    try {
      const res = await api.listAllGroups();
      setAllGroups(res.groups);
      setTrackedIds(new Set(res.trackedIds));
      writePaytrolCache(token, "allGroups", res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load SplitEco groups.");
    } finally {
      setLoading(false);
    }
  }, [api, token]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const trackedGroups = React.useMemo(
    () => allGroups.filter((g) => trackedIds.has(g.id)),
    [allGroups, trackedIds],
  );

  const availableToImport = React.useMemo(() => {
    const q = importSearch.trim().toLowerCase();
    return allGroups.filter((g) => {
      if (trackedIds.has(g.id)) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.members.some((m) => m.displayName.toLowerCase().includes(q))
      );
    });
  }, [allGroups, trackedIds, importSearch]);

  const toggleExpand = (groupId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const handleImportGroup = async (group: PaytrolGroup) => {
    setImportingId(group.id);
    setError(null);
    try {
      await api.trackGroup(group.id);
      setTrackedIds((prev) => new Set(prev).add(group.id));
      setToast(`Imported "${group.name}" into Paytrol`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import group.");
    } finally {
      setImportingId(null);
    }
  };

  const handleUntrackGroup = async (group: PaytrolGroup) => {
    if (
      !window.confirm(
        `Remove "${group.name}" from Paytrol? This only stops tracking it in Paytrol — it stays untouched in SplitEco.`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      await api.untrackGroup(group.id);
      setTrackedIds((prev) => {
        const next = new Set(prev);
        next.delete(group.id);
        return next;
      });
      setExpandedIds((prev) => {
        const next = new Set(prev);
        next.delete(group.id);
        return next;
      });
      setToast(`Removed "${group.name}" from Paytrol`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove group from Paytrol.");
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.createGroup(newGroupName.trim());
      setAllGroups((prev) => [created, ...prev]);
      setTrackedIds((prev) => new Set(prev).add(created.id));
      setNewGroupName("");
      setToast(`Created & tracked "${created.name}"`);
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
      setAllGroups((prev) => prev.map((g) => (g.id === groupId ? updated : g)));
      setMemberName("");
      setMemberEmail("");
      setAddingToGroup(null);
      setToast("Rider added to SplitEco group");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add member.");
    }
  };

  const handleRemoveMember = async (groupId: string, memberSub: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this SplitEco group?`)) return;
    setError(null);
    try {
      const updated = await api.removeGroupMember(groupId, memberSub);
      setAllGroups((prev) => prev.map((g) => (g.id === groupId ? updated : g)));
      setToast(`Removed ${name}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not remove member (they may have an unsettled balance in SplitEco).",
      );
    }
  };

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="flex items-start justify-between gap-2 pt-1">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Groups</h1>
            <p className="text-xs text-slate-500">Only groups imported from SplitEco are tracked here</p>
          </div>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold shadow-xs transition active:scale-95 ${
              importOpen
                ? "border-slate-300 bg-slate-100 text-slate-700"
                : "border-[#166534] bg-[#166534] text-white"
            }`}
          >
            {importOpen ? <X className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
            {importOpen ? "Done" : "Import"}
          </button>
        </header>

        {/* Import from SplitEco panel */}
        {importOpen && (
          <section className="rounded-2xl border border-[#166534]/30 bg-white p-3.5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Import from SplitEco</h2>
                <p className="text-[11px] text-slate-500">Pick which SplitEco groups to track in Paytrol</p>
              </div>
            </div>

            {allGroups.length - trackedGroups.length > 4 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={importSearch}
                  onChange={(e) => setImportSearch(e.target.value)}
                  placeholder="Search SplitEco groups…"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs outline-none focus:border-[#166534] focus:bg-white"
                />
              </div>
            )}

            {availableToImport.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                {allGroups.length === 0
                  ? "No groups found in SplitEco yet. Create one below."
                  : importSearch.trim()
                    ? `No SplitEco groups match "${importSearch.trim()}".`
                    : "All of your SplitEco groups are already imported."}
              </p>
            ) : (
              <div className="max-h-60 space-y-1.5 overflow-y-auto">
                {availableToImport.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{g.name}</p>
                      <p className="text-[11px] text-slate-500">{g.members.length} members</p>
                    </div>
                    <button
                      type="button"
                      disabled={importingId === g.id}
                      onClick={() => void handleImportGroup(g)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#166534] px-3 py-1.5 text-xs font-bold text-white transition active:scale-95 disabled:opacity-60"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {importingId === g.id ? "Adding…" : "Import"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <form onSubmit={handleCreateGroup} className="flex gap-2">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="Create new carpool group…"
            className="flex-1 rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-sm shadow-xs outline-none focus:border-[#166534]"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1 rounded-2xl bg-[#166534] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition active:scale-95 disabled:opacity-60"
          >
            <Plus className="h-4 w-4" /> New
          </button>
        </form>

        {error && (
          <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">{error}</p>
        )}

        {loading ? (
          <div className="space-y-2.5 animate-pulse">
            <div className="h-16 rounded-2xl bg-white" />
            <div className="h-16 rounded-2xl bg-white" />
          </div>
        ) : trackedGroups.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-xs space-y-3">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-[#166534]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-800">No groups imported yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Import only the carpool groups you want Paytrol to track from SplitEco, or create a new one above.
              </p>
            </div>
            {allGroups.length > 0 && !importOpen && (
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#166534] px-4 py-2 text-xs font-bold text-white shadow-xs transition active:scale-95"
              >
                <Download className="h-3.5 w-3.5" /> Import from SplitEco ({allGroups.length})
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {trackedGroups.map((group) => {
              const isOpen = expandedIds.has(group.id);
              return (
                <section
                  key={group.id}
                  className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs"
                >
                  {/* Collapsed / Expandable header */}
                  <button
                    type="button"
                    onClick={() => toggleExpand(group.id)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-slate-400">
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-bold text-slate-900">{group.name}</h2>
                        <p className="text-[11px] text-slate-500">{group.members.length} members</p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center -space-x-1.5">
                      {group.members.slice(0, 4).map((m) => (
                        <Avatar
                          key={m.userId}
                          name={m.displayName}
                          seed={m.userId}
                          src={m.avatarUrl ?? null}
                          size="xs"
                          className="ring-2 ring-white"
                        />
                      ))}
                      {group.members.length > 4 && (
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[9px] font-bold text-slate-600 ring-2 ring-white">
                          +{group.members.length - 4}
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Expanded body */}
                  {isOpen && (
                    <div className="border-t border-slate-100 px-4 pt-3 pb-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingToGroup(addingToGroup === group.id ? null : group.id)}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#166534] transition active:scale-95 hover:bg-emerald-100"
                        >
                          <UserPlus className="h-3.5 w-3.5" /> Add person
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUntrackGroup(group)}
                          className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition active:scale-95 hover:bg-slate-200"
                        >
                          <EyeOff className="h-3.5 w-3.5" /> Hide from Paytrol
                        </button>
                      </div>

                      {addingToGroup === group.id && (
                        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <input
                            type="text"
                            value={memberName}
                            onChange={(e) => setMemberName(e.target.value)}
                            placeholder="Name"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#166534]"
                          />
                          <input
                            type="email"
                            value={memberEmail}
                            onChange={(e) => setMemberEmail(e.target.value)}
                            placeholder="Email (optional — links their SplitEco account)"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#166534]"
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
                          <li key={m.userId} className="flex items-center justify-between gap-2.5 py-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Avatar name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="sm" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900">
                                  {m.displayName}{" "}
                                  {m.isPlaceholder && (
                                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                      Guest
                                    </span>
                                  )}
                                </p>
                                {m.email && <p className="truncate text-xs text-slate-400">{m.email}</p>}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(group.id, m.userId, m.displayName)}
                              aria-label={`Remove ${m.displayName}`}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </MobileShell>
  );
}
