const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Reads the readable (non-HttpOnly) csrf_token cookie set at login/refresh. */
export function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|; )csrf_token=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function buildHeaders(options: RequestInit): HeadersInit {
  const method = (options.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (MUTATING_METHODS.has(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers["x-csrf-token"] = csrf;
  }
  return headers;
}

export async function fetchApi(url: string, options: RequestInit = {}): Promise<Response> {
  // Ensure credentials are included by default to send cookies
  const fetchOptions: RequestInit = {
    ...options,
    credentials: options.credentials || "include",
    headers: buildHeaders(options),
  };

  let response = await fetch(url, fetchOptions);

  // If unauthorized, attempt to refresh token
  if (response.status === 401) {
    try {
      const refreshRes = await fetch("http://localhost:4000/api/auth/refresh", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });

      if (refreshRes.ok) {
        // Retry the original request with a freshly-rotated CSRF header
        response = await fetch(url, { ...fetchOptions, headers: buildHeaders(options) });
      } else {
        // Refresh failed, redirect to login (if in browser)
        if (typeof window !== "undefined") {
          window.location.href = "/login";
        }
      }
    } catch (error) {
      console.error("Failed to refresh token:", error);
      if (typeof window !== "undefined") {
        window.location.href = "/login";
      }
    }
  }

  return response;
}
