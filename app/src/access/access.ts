import { api, type Connection, type KeyInfo, type Project } from "../api";
import { confirm } from "../confirm.svelte";

/** What can reach the projects: their keys and the apps connected to them. */
export type ProjectKey = KeyInfo & { project: Project };
export type ProjectApp = Connection & { project: Project };

export async function loadKeys(projects: Project[]): Promise<ProjectKey[]> {
  const each = await Promise.all(
    projects.map(async (project) => {
      const { keys } = await api<{ keys: KeyInfo[] }>(`/projects/${project.id}`);
      return keys.map((k) => ({ ...k, project }));
    }),
  );
  return each.flat();
}

export async function loadApps(projects: Project[]): Promise<ProjectApp[]> {
  const each = await Promise.all(
    projects.map(async (project) => {
      const { connections } = await api<{ connections: Connection[] }>(
        `/projects/${project.id}/connections`,
      );
      return connections.map((a) => ({ ...a, project }));
    }),
  );
  return each.flat();
}

/** Both ask first, and say whether it was done. */
export async function revokeKey(key: ProjectKey): Promise<boolean> {
  const yes = await confirm({
    title: `Revoke “${key.name}”?`,
    text: "Anything using this key stops working.",
    action: "Revoke",
  });
  if (yes) await api(`/projects/${key.project.id}/keys/${key.id}`, { method: "DELETE" });
  return yes;
}

export async function disconnectApp(app: ProjectApp): Promise<boolean> {
  const yes = await confirm({
    title: `Disconnect ${app.client}?`,
    text: `It loses access to ${app.project.name}.`,
    action: "Disconnect",
  });
  if (yes) await api(`/projects/${app.project.id}/connections/${app.id}`, { method: "DELETE" });
  return yes;
}
