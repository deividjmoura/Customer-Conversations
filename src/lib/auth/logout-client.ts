export async function requestServerLogout(fetcher: typeof fetch = fetch): Promise<void> {
  const response = await fetcher("/api/auth/logout", {
    method: "POST",
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("logout_failed");
  }
}
