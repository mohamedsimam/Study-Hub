"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Save, UserCircle2 } from "lucide-react";
import { notifyAuthChange } from "@/components/layout/AppShell";
import { Card, PageHeader } from "@/components/shared/UI";
import type { Gender, UserProfile } from "@/types";

export function ProfileView() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [fullName, setFullName] = useState("");
  const [address, setAddress] = useState("");
  const [phoneNo, setPhoneNo] = useState("");
  const [zipCode, setZipCode] = useState("");
  const [school, setSchool] = useState("");
  const [gender, setGender] = useState<Gender>("Male");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [nic, setNic] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/profile", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load profile.");
      }
      const json = (await res.json()) as { profile: UserProfile };
      const p = json.profile;
      setProfile(p);
      setFullName(p.fullName ?? "");
      setAddress(p.address ?? "");
      setPhoneNo(p.phoneNo ?? "");
      setZipCode(p.zipCode ?? "");
      setSchool(p.school ?? "");
      setGender(p.gender === "Female" ? "Female" : "Male");
      setDateOfBirth(p.dateOfBirth ?? "");
      setNic(p.nic ?? "");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadProfile();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          address,
          phoneNo,
          zipCode,
          school,
          gender,
          dateOfBirth,
          nic,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        profile?: UserProfile;
        error?: string;
      };
      if (!res.ok || !json.profile) {
        throw new Error(json.error || "Could not update profile.");
      }
      setProfile(json.profile);
      setMessage("Profile saved.");
      notifyAuthChange();
      window.setTimeout(() => setMessage(""), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update profile.");
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    notifyAuthChange();
    router.replace("/login");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Profile"
        subtitle="Manage your personal student details. All academic records and daily logs are stored under this profile."
        actions={
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      {loading && !profile ? (
        <Card>
          <p className="py-8 text-center text-sm text-[var(--text-secondary)]">
            Loading profile...
          </p>
        </Card>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          <Card className="space-y-5">
            <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] pb-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600/15 text-blue-500">
                <UserCircle2 className="h-7 w-7" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold text-[var(--text-primary)]">
                  {profile?.fullName}
                </div>
                <div className="truncate text-xs text-[var(--text-secondary)]">
                  {profile?.email}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Account Email
                </label>
                <input
                  type="email"
                  disabled
                  value={profile?.email ?? ""}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-muted)] px-3.5 py-2 text-sm text-[var(--text-secondary)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Phone No *
                </label>
                <input
                  type="tel"
                  required
                  value={phoneNo}
                  onChange={(e) => setPhoneNo(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  NIC *
                </label>
                <input
                  type="text"
                  required
                  value={nic}
                  onChange={(e) => setNic(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  School *
                </label>
                <input
                  type="text"
                  required
                  value={school}
                  onChange={(e) => setSchool(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Date of Birth *
                </label>
                <input
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Address *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                  Zip Code *
                </label>
                <input
                  type="text"
                  required
                  value={zipCode}
                  onChange={(e) => setZipCode(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div className="sm:col-span-2">
                <span className="mb-1.5 block text-xs text-[var(--text-secondary)]">
                  Gender *
                </span>
                <div className="grid grid-cols-2 gap-2.5 max-w-sm">
                  {(["Male", "Female"] as Gender[]).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setGender(option)}
                      className={`rounded-xl border py-2 text-sm font-medium transition-colors ${
                        gender === option
                          ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400"
                          : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? "Saving..." : "Save Profile"}</span>
              </button>
            </div>
          </Card>
        </form>
      )}
    </div>
  );
}
