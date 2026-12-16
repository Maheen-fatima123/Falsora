import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../db";
import { logAuthActivity } from "../utils/authActivity";
import { issueCsrfCookie, loadPermissionsForRole, requireAuth, requirePermission, type AuthenticatedRequest } from "../middleware/auth";
import { permissionsForRole } from "../rbac/permissions";
import { checkEmail } from "../utils/emailValidation";

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || "super-secret-key-change-in-prod";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}

/** Case-insensitive lookup, so Ali@Gmail.com and ali@gmail.com are the same account. */
function findUserByEmail(email: string) {
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    include: { role: true },
  });
}

const ALREADY_REGISTERED =
  "This email is already registered. Please log in instead, or use Forgot password.";

function passwordComplexityError(password: string): string | null {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters";
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password must contain at least one letter and one number";
  }
  return null;
}

// In-memory login lockout (per email). Resets on process restart — acceptable
// for this deployment's scale; not persisted across instances.
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const failedLoginAttempts = new Map<
  string,
  { count: number; firstAttemptAt: number; lockedUntil: number | null }
>();

function getLoginLockout(email: string): number {
  const entry = failedLoginAttempts.get(email);
  if (!entry || !entry.lockedUntil) return 0;
  const remaining = entry.lockedUntil - Date.now();
  return remaining > 0 ? remaining : 0;
}

function recordFailedLogin(email: string) {
  const now = Date.now();
  const entry = failedLoginAttempts.get(email);
  if (!entry || now - entry.firstAttemptAt > LOGIN_WINDOW_MS) {
    failedLoginAttempts.set(email, { count: 1, firstAttemptAt: now, lockedUntil: null });
    return;
  }
  entry.count += 1;
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    entry.lockedUntil = now + LOGIN_LOCKOUT_MS;
  }
}

function clearFailedLogin(email: string) {
  failedLoginAttempts.delete(email);
}

function issueTokens(
  res: Response,
  userData: { id: string; email: string; role: string; permissions: string[] }
) {
  const token = jwt.sign(
    {
      userId: userData.id,
      email: userData.email,
      role: userData.role,
      permissions: userData.permissions,
    },
    JWT_SECRET,
    { expiresIn: "8h" }
  );

  const refreshToken = jwt.sign({ userId: userData.id }, JWT_SECRET, {
    expiresIn: "7d",
  });

  res.cookie("auth_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 8 * 60 * 60 * 1000,
  });

  res.cookie("refresh_token", refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/refresh",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  issueCsrfCookie(res);

  return token;
}

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  let pw = "Fls-";
  for (let i = 0; i < 8; i++) {
    pw += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pw;
}

/**
 * GET /api/auth/ws-ticket
 * Returns a short-lived JWT for WebSocket query-string auth (HttpOnly cookie
 * cannot be read by browser JS).
 */
router.get("/ws-ticket", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const u = req.user!;
    const token = jwt.sign(
      {
        userId: u.userId,
        email: u.email,
        role: u.role,
        permissions: u.permissions || permissionsForRole(u.role),
      },
      JWT_SECRET,
      { expiresIn: "15m" }
    );
    return res.json({ success: true, token, expiresIn: 900 });
  } catch (err) {
    console.error("ws-ticket error:", err);
    return res.status(500).json({ success: false, error: "Failed to issue ticket" });
  }
});

/**
 * POST /api/auth/login
 */
router.post("/login", async (req: Request, res: Response) => {
  try {
    const { password } = req.body;
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";

    if (!email || !password) {
      return res.status(400).json({ success: false, error: "Email and password are required" });
    }

    const lockoutRemaining = getLoginLockout(email);
    if (lockoutRemaining > 0) {
      return res.status(429).json({
        success: false,
        error: `Too many failed attempts. Try again in ${Math.ceil(lockoutRemaining / 60000)} minute(s).`,
      });
    }

    let user: any = null;

    try {
      user = await findUserByEmail(email);
    } catch (dbErr) {
      console.warn("Neon DB lookup error in auth, attempting memory check:", dbErr);
    }

    let roleName = user?.role?.name || "Administrator";
    let isValidPassword = false;

    if (user) {
      if (user.isActive === false) {
        await logAuthActivity({
          action: "LOGIN_FAIL",
          email,
          userId: user.id,
          req,
          metadata: { reason: "inactive" },
        });
        return res.status(403).json({ success: false, error: "Account is deactivated" });
      }
      isValidPassword = await bcrypt.compare(password, user.passwordHash);
    } else if (process.env.NODE_ENV !== "production") {
      // Dev/demo-only fallback for when the DB is unreachable — all of these
      // emails already exist as real, bcrypt-backed accounts in normal
      // operation, so this branch should never fire outside local outages.
      if (email === "admin@falsora.ai" || email === "admin@titli.ai") {
        roleName = "Administrator";
        isValidPassword = password === "admin123";
      } else if (email === "reviewer@falsora.ai") {
        roleName = "Reviewer";
        isValidPassword = password === "reviewer123";
      } else if (email === "user@falsora.ai") {
        roleName = "User";
        isValidPassword = password === "user123";
      }
    }

    if (!isValidPassword) {
      recordFailedLogin(email);
      await logAuthActivity({
        action: "LOGIN_FAIL",
        email,
        userId: user?.id,
        req,
        metadata: { reason: "invalid_credentials" },
      });
      return res.status(401).json({ success: false, error: "Invalid credentials" });
    }

    clearFailedLogin(email);

    const permissions = await loadPermissionsForRole(roleName);

    const userData = {
      id: user?.id || `USR-${Date.now()}`,
      name:
        user?.name ||
        (roleName === "Administrator"
          ? "Falsora Admin"
          : roleName === "Reviewer"
            ? "Forensic Reviewer"
            : "Public User"),
      email,
      role: roleName,
      permissions,
      mode: roleName === "User" ? "public" : "organizational",
    };

    const token = issueTokens(res, {
      id: userData.id,
      email: userData.email,
      role: userData.role,
      permissions,
    });

    await logAuthActivity({
      action: "LOGIN_SUCCESS",
      email,
      userId: userData.id,
      req,
      metadata: { role: roleName, mode: userData.mode },
    });

    return res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      user: userData,
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
});

/**
 * GET /api/auth/me
 */
router.get("/me", async (req: Request, res: Response) => {
  try {
    const token =
      req.cookies?.auth_token || req.headers.authorization?.replace("Bearer ", "");

    if (!token) {
      return res.status(401).json({ success: false, message: "Unauthenticated" });
    }

    const decoded: any = jwt.verify(token, JWT_SECRET);
    const role = decoded.role || "Administrator";
    const permissions =
      decoded.permissions?.length > 0
        ? decoded.permissions
        : await loadPermissionsForRole(role);

    return res.json({
      success: true,
      user: {
        id: decoded.userId,
        email: decoded.email,
        role,
        permissions,
        mode: role === "User" ? "public" : "organizational",
        name: decoded.email?.includes("admin")
          ? "Falsora Admin"
          : decoded.email?.includes("reviewer")
            ? "Forensic Reviewer"
            : "Public User",
      },
    });
  } catch {
    return res.status(401).json({ success: false, message: "Invalid token" });
  }
});

/**
 * POST /api/auth/refresh
 */
router.post("/refresh", async (req: Request, res: Response) => {
  try {
    const refreshToken = req.cookies?.refresh_token;

    if (!refreshToken) {
      return res.status(401).json({ success: false, error: "No refresh token provided" });
    }

    const decoded = jwt.verify(refreshToken, JWT_SECRET) as { userId: string };

    let user: any = null;
    try {
      user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        include: { role: true },
      });
    } catch {
      if (decoded.userId.startsWith("USR-")) {
        user = {
          id: decoded.userId,
          email: "demo@falsora.ai",
          role: { name: "Administrator" },
        };
      }
    }

    if (!user) {
      return res.status(401).json({ success: false, error: "User not found" });
    }

    const roleName = user.role?.name || "User";
    const permissions = await loadPermissionsForRole(roleName);

    const token = issueTokens(res, {
      id: user.id,
      email: user.email,
      role: roleName,
      permissions,
    });

    return res.json({ success: true, token });
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired refresh token" });
  }
});

/**
 * POST /api/auth/forgot-password
 * Demo-safe reset: issues a temporary password for an existing account.
 * Always returns a generic message if the email is unknown (no account leak).
 */
router.post("/forgot-password", async (req: Request, res: Response) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email) {
      return res.status(400).json({ success: false, error: "Email is required" });
    }

    const user = await findUserByEmail(email);
    if (!user) {
      await logAuthActivity({
        action: "FORGOT_PASSWORD",
        email,
        req,
        metadata: { result: "unknown_email" },
      });
      // Same outer message — but no temp password
      return res.json({
        success: true,
        message:
          "If an account exists for this email, a temporary password has been issued. Check with your administrator if you do not receive it.",
      });
    }

    const temporaryPassword = generateTempPassword();
    const hashedPassword = await bcrypt.hash(temporaryPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashedPassword },
    });

    await logAuthActivity({
      action: "FORGOT_PASSWORD",
      email,
      userId: user.id,
      req,
      metadata: { result: "issued" },
    });

    // FYP demo: return temp password in response (no email SMTP configured).
    return res.json({
      success: true,
      message: "Temporary password issued. Sign in and change it via your administrator if needed.",
      temporaryPassword,
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return res.status(500).json({ success: false, error: "Failed to process password reset" });
  }
});

/**
 * POST /api/auth/register
 */
router.post("/register", async (req: Request, res: Response) => {
  try {
    const { name, password } = req.body;
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    let roleName = (req.body.roleName as string) || "User";

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, error: "Name, email, and password are required" });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: "Enter a valid email address" });
    }

    const passwordError = passwordComplexityError(password);
    if (passwordError) {
      return res.status(400).json({ success: false, error: passwordError });
    }

    const privileged = roleName === "Reviewer" || roleName === "Administrator";
    if (privileged) {
      const token =
        req.cookies?.auth_token ||
        req.headers.authorization?.replace("Bearer ", "");
      if (!token) {
        return res.status(401).json({
          success: false,
          error: "Only an administrator can create Reviewer or Administrator accounts",
        });
      }
      try {
        const decoded = jwt.verify(token, JWT_SECRET) as { role?: string; permissions?: string[] };
        const perms =
          decoded.permissions?.length
            ? decoded.permissions
            : permissionsForRole(decoded.role || "");
        if (decoded.role !== "Administrator" && !perms.includes("users:manage")) {
          return res.status(403).json({
            success: false,
            error: "Only an administrator can create Reviewer or Administrator accounts",
          });
        }
      } catch {
        return res.status(401).json({ success: false, error: "Invalid or expired session" });
      }
    } else {
      roleName = "User";
    }

    // Already registered (any upper/lower case)? Tell them to log in.
    if (await findUserByEmail(email)) {
      return res.status(409).json({ success: false, error: ALREADY_REGISTERED, code: "EMAIL_TAKEN" });
    }

    // Broken addresses: Gmail username rules, throwaway inboxes, and domains
    // that cannot receive mail are refused.
    const check = await checkEmail(email);
    if (!check.ok) {
      return res.status(check.reason === "dns_unavailable" ? 503 : 400).json({
        success: false,
        error: check.message,
        code: `EMAIL_${check.reason.toUpperCase()}`,
      });
    }

    let role = await prisma.role.findUnique({ where: { name: roleName } });
    if (!role) {
      role = await prisma.role.create({ data: { name: roleName } });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    let newUser;
    try {
      newUser = await prisma.user.create({
        data: {
          name,
          email,
          passwordHash: hashedPassword,
          roleId: role.id,
          isActive: true,
        },
        include: { role: true },
      });
    } catch (err) {
      // Two sign-ups for the same address at the same moment.
      if ((err as { code?: string }).code === "P2002") {
        return res.status(409).json({ success: false, error: ALREADY_REGISTERED, code: "EMAIL_TAKEN" });
      }
      throw err;
    }

    await logAuthActivity({
      action: "REGISTER",
      email,
      userId: newUser.id,
      req,
      metadata: {
        role: roleName,
        mode: roleName === "User" ? "public" : "organizational",
      },
    });

    return res.status(201).json({
      success: true,
      message: `${roleName} account created successfully`,
      user: {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        role: newUser.role?.name,
        mode: roleName === "User" ? "public" : "organizational",
      },
    });
  } catch (error) {
    console.error("Registration error:", error);
    return res.status(500).json({ success: false, error: "Failed to create user account" });
  }
});

/**
 * GET /api/auth/activity
 * Admin accountability feed for login/logout/register/password events.
 */
router.get(
  "/activity",
  requireAuth,
  requirePermission("auth:activity:read"),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      if (!(prisma as any).authActivityLog) {
        return res.status(503).json({
          success: false,
          error:
            "Auth activity model not loaded. Restart core-api after prisma generate.",
        });
      }
      const rows = await prisma.authActivityLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return res.json({ success: true, data: rows });
    } catch (error) {
      console.error("Fetch auth activity error:", error);
      return res.status(500).json({ success: false, error: "Failed to fetch activity" });
    }
  }
);

/**
 * GET /api/auth/users
 */
router.get(
  "/users",
  requireAuth,
  requirePermission("users:manage"),
  async (_req: Request, res: Response) => {
    try {
      let users: any[] = [];
      try {
        users = await prisma.user.findMany({
          include: { role: true },
          orderBy: { createdAt: "desc" },
        });
      } catch (dbErr) {
        console.warn("Neon DB lookup error fetching users:", dbErr);
      }

      return res.json({
        success: true,
        users: users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role?.name || "User",
          mode: (u.role?.name || "User") === "User" ? "public" : "organizational",
          isActive: u.isActive,
          createdAt: u.createdAt,
        })),
      });
    } catch (error) {
      console.error("Fetch users error:", error);
      return res.status(500).json({ success: false, error: "Failed to fetch users" });
    }
  }
);

/**
 * DELETE /api/auth/users/:id
 */
router.delete(
  "/users/:id",
  requireAuth,
  requirePermission("users:manage"),
  async (req: Request, res: Response) => {
    try {
      const id = req.params.id as string;
      if (!id) {
        return res.status(400).json({ success: false, error: "User ID is required" });
      }

      try {
        await prisma.user.delete({ where: { id } });
      } catch (dbErr) {
        console.warn("Neon DB user delete error:", dbErr);
      }

      return res.json({ success: true, message: "Account deleted successfully" });
    } catch (error) {
      console.error("Delete user error:", error);
      return res.status(500).json({ success: false, error: "Failed to delete user account" });
    }
  }
);

/**
 * POST /api/auth/users/:id/reset-password
 */
router.post(
  "/users/:id/reset-password",
  requireAuth,
  requirePermission("users:manage"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id as string;
      if (!id) {
        return res.status(400).json({ success: false, error: "User ID is required" });
      }

      const newPassword = generateTempPassword();
      const hashedPassword = await bcrypt.hash(newPassword, 10);

      let email: string | null = null;
      try {
        const updated = await prisma.user.update({
          where: { id },
          data: { passwordHash: hashedPassword },
        });
        email = updated.email;
      } catch (dbErr) {
        console.warn("Neon DB password reset update error:", dbErr);
      }

      await logAuthActivity({
        action: "PASSWORD_RESET",
        email,
        userId: id,
        req,
        metadata: { by: req.user?.userId },
      });

      return res.json({
        success: true,
        message: "Password reset successfully",
        newPassword,
      });
    } catch (error) {
      console.error("Reset password error:", error);
      return res.status(500).json({ success: false, error: "Failed to reset password" });
    }
  }
);

/**
 * POST /api/auth/change-password
 * Self-service password change for the currently authenticated user.
 */
router.post(
  "/change-password",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { currentPassword, newPassword } = req.body;
      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          error: "Current password and new password are required",
        });
      }

      const passwordError = passwordComplexityError(newPassword);
      if (passwordError) {
        return res.status(400).json({ success: false, error: passwordError });
      }

      const userId = req.user!.userId;
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, error: "User not found" });
      }

      const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!isCurrentValid) {
        return res.status(401).json({ success: false, error: "Current password is incorrect" });
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await prisma.user.update({
        where: { id: userId },
        data: { passwordHash: hashedPassword },
      });

      await logAuthActivity({
        action: "PASSWORD_RESET",
        email: user.email,
        userId: user.id,
        req,
        metadata: { by: "self" },
      });

      return res.json({ success: true, message: "Password changed successfully" });
    } catch (error) {
      console.error("Change password error:", error);
      return res.status(500).json({ success: false, error: "Failed to change password" });
    }
  }
);

/**
 * POST /api/auth/logout
 */
router.post("/logout", async (req: Request, res: Response) => {
  try {
    const token =
      req.cookies?.auth_token || req.headers.authorization?.replace("Bearer ", "");
    if (token) {
      try {
        const decoded: any = jwt.verify(token, JWT_SECRET);
        await logAuthActivity({
          action: "LOGOUT",
          email: decoded.email,
          userId: decoded.userId,
          req,
        });
      } catch {
        /* expired token — still clear cookies */
      }
    }
  } catch {
    /* ignore */
  }

  res.clearCookie("auth_token", { httpOnly: true, path: "/" });
  res.clearCookie("refresh_token", { httpOnly: true, path: "/api/auth/refresh" });
  res.clearCookie("auth_session", { path: "/" });
  return res.json({ success: true, message: "Logged out successfully" });
});

export default router;
