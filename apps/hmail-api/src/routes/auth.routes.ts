import { Router } from "express";
import { z, ZodError } from "zod";
import {
  AuthError,
  getAuthContext,
  getSessionTokenFromRequest,
  listTenantWorkspaceUsers,
  loginUser,
  loginTesterUser,
  logoutSession,
  resolveTenantBySlug,
  sanitizeUser,
  updateUserMailPushEnabled,
  updateUserThemeVersion,
} from "../services/auth.service.js";
import { isPmailTesterBypassEnabled } from "../services/pmail-tester.service.js";
import { getTenantMailOnboardingStatus } from "../services/mail-onboarding.service.js";
import {
  getLoginPreflight,
  serializeUserMailConfig,
  updateUserMailConfigAuthenticated,
} from "../services/user-mail-config.service.js";
import { isMailProviderPresetKey, resolveMailConfigFromPreset } from "../data/mail-providers.js";
import { getEnv } from "../config/env.js";
import { toClientError } from "../lib/client-error.js";
import { MAIL_SESSION_TTL_MS } from "../lib/mail-session-ttl.js";
import { requireAuth } from "../middleware/auth.js";
import { touchSessionPresence } from "../services/user-presence.service.js";
import { getActiveTenantUiPolicies, TENANT_UI_POLICY_KEYS } from "../services/tenant-ui-policy.service.js";
import { blockWhenTenantUiFeatureHidden } from "../middleware/requireTenantUiFeature.js";
import { isBusinessVertical, selectBusinessVertical } from "../services/business-vertical.service.js";
import { attributeReferralSignup } from "../services/referral-lead.service.js";
import {
  ensurePrimaryMailAccount,
  getActiveMailAccountSummary,
} from "../services/mail-account.service.js";

const loginSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(1),
  providerPreset: z.string().optional(),
  imapHost: z.string().optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecure: z.boolean().optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  referrerEmail: z.string().email().optional(),
});

const userMailConfigBodySchema = z.object({
  providerPreset: z.string().min(1),
  imapHost: z.string().optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecure: z.boolean().optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  testPassword: z.string().min(1).optional(),
});

const businessVerticalSchema = z.object({
  businessVertical: z.string().min(1),
});

const themeSchema = z.object({
  uiThemeVersion: z.enum(["dark", "light"]),
});

const mailPushSchema = z.object({
  enabled: z.boolean(),
});

export const authRouter = Router();

authRouter.get("/tenant/:slug", async (req, res, next) => {
  try {
    const status = await getTenantMailOnboardingStatus(req.params.slug);
    const tenant = await resolveTenantBySlug(req.params.slug);
    res.json({
      slug: status.tenantSlug,
      name: status.tenantName,
      branding: tenant.branding,
      mailOnboardingComplete: status.mailOnboardingComplete,
      mail: status.mail,
    });
  } catch (err) {
    if (err instanceof AuthError || err instanceof Error) {
      res.status(404).json({ error: err.message });
      return;
    }
    next(err);
  }
});

authRouter.get("/login-preflight", async (req, res, next) => {
  try {
    const tenantSlug = z.string().min(1).parse(req.query.tenantSlug);
    const email = z.string().email().parse(req.query.email);
    const result = await getLoginPreflight(tenantSlug, email);
    res.json(result);
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Enter a valid email address to continue." });
      return;
    }
    const clientError = toClientError(err);
    res.status(clientError.status).json({
      error: clientError.message,
      ...(clientError.code ? { code: clientError.code } : {}),
    });
  }
});

const gmailAppPasswordGuideSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email(),
  loginResumePath: z.string().max(500).optional(),
});

authRouter.post("/gmail-app-password-guide", async (req, res, next) => {
  try {
    const body = gmailAppPasswordGuideSchema.parse(req.body);
    await resolveTenantBySlug(body.tenantSlug);
    const { sendGmailAppPasswordGuideIfNeeded } = await import(
      "../services/gmail-app-password-guide.service.js"
    );
    const result = await sendGmailAppPasswordGuideIfNeeded({
      email: body.email,
      loginResumePath: body.loginResumePath,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Enter a valid Gmail address to continue." });
      return;
    }
    if (err instanceof AuthError) {
      res.status(404).json({ error: err.message });
      return;
    }
    const clientError = toClientError(err);
    res.status(clientError.status).json({
      error: clientError.message,
      ...(clientError.code ? { code: clientError.code } : {}),
    });
  }
});

const testerLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/tester/login", async (req, res, next) => {
  try {
    if (!isPmailTesterBypassEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    const body = testerLoginSchema.parse(req.body);
    const { token, user } = await loginTesterUser({
      email: body.email,
      password: body.password,
      ipAddress: req.ip,
      userAgent: req.get("user-agent") ?? undefined,
    });

    const env = getEnv();
    res.cookie("hmail_session", token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: "lax",
      maxAge: MAIL_SESSION_TTL_MS,
    });

    res.json({
      token,
      user: {
        ...sanitizeUser(user),
        tenantUi: await getActiveTenantUiPolicies(user.tenant.id, user.email),
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(401).json({ error: err.message });
      return;
    }
    next(err);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const { token, user } = await loginUser({
      tenantSlug: body.tenantSlug,
      email: body.email,
      password: body.password,
      providerPreset: body.providerPreset,
      imapHost: body.imapHost,
      imapPort: body.imapPort,
      imapSecure: body.imapSecure,
      smtpHost: body.smtpHost,
      smtpPort: body.smtpPort,
      smtpSecure: body.smtpSecure,
      ipAddress: req.ip,
      userAgent: req.get("user-agent") ?? undefined,
    });

    const env = getEnv();
    res.cookie("hmail_session", token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: "lax",
      maxAge: MAIL_SESSION_TTL_MS,
    });

    if (body.referrerEmail) {
      await attributeReferralSignup({
        userId: user.id,
        userEmail: user.email,
        tenantId: user.tenant.id,
        referrerEmail: body.referrerEmail,
        displayName: user.displayName,
      });
    }

    res.json({
      token,
      user: {
        ...sanitizeUser(user),
        tenantUi: await getActiveTenantUiPolicies(user.tenant.id, user.email),
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(401).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Invalid login request" });
      return;
    }
    const clientError = toClientError(err);
    console.error("[auth/login]", err);
    res.status(clientError.status).json({
      error: clientError.message,
      ...(clientError.code ? { code: clientError.code } : {}),
    });
  }
});

authRouter.post("/logout", async (req, res, next) => {
  try {
    const context = await getAuthContext(req);
    const header = req.headers.authorization;
    const bearer = header?.startsWith("Bearer ") ? header.slice(7) : null;
    const token = bearer || (req.cookies?.hmail_session as string | undefined);
    if (token) await logoutSession(token);

    res.clearCookie("hmail_session");
    res.json({ ok: true, user: context ? sanitizeUser(context.user) : null });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", async (req, res, next) => {
  try {
    const context = await getAuthContext(req);
    if (!context) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    await ensurePrimaryMailAccount(context.user, context.mailPassword);
    const mailSummary = await getActiveMailAccountSummary(context.user.id, context.activeMailAccountId);
    const tenantUi = await getActiveTenantUiPolicies(context.user.tenant.id, context.user.email);
    res.json({
      user: {
        ...sanitizeUser(context.user, {
          activeMailAccount: mailSummary.activeMailAccount,
          mailAccountCount: mailSummary.mailAccountCount,
        }),
        tenantUi,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/presence/heartbeat", requireAuth, async (req, res, next) => {
  try {
    const token = getSessionTokenFromRequest(req);
    const lastActiveAt = token ? await touchSessionPresence(token) : null;
    if (token && req.cookies?.hmail_session) {
      const env = getEnv();
      res.cookie("hmail_session", token, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: "lax",
        maxAge: MAIL_SESSION_TTL_MS,
      });
    }
    res.json({
      ok: true,
      lastActiveAt: lastActiveAt ?? new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/organization-users", requireAuth, blockWhenTenantUiFeatureHidden(
  TENANT_UI_POLICY_KEYS.HIDE_MESSAGING,
  "Messaging is temporarily unavailable for this workspace.",
), async (req, res, next) => {
  try {
    const users = await listTenantWorkspaceUsers(req.auth!.user.tenant.id, req.auth!.user.id);
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

authRouter.patch("/me/theme", requireAuth, async (req, res, next) => {
  try {
    const body = themeSchema.parse(req.body);
    const user = await updateUserThemeVersion(req.auth!.user.id, body.uiThemeVersion);
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.patch("/me/mail-push", requireAuth, async (req, res, next) => {
  try {
    const body = mailPushSchema.parse(req.body);
    const user = await updateUserMailPushEnabled(req.auth!.user.id, body.enabled);
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/business-vertical", requireAuth, async (req, res, next) => {
  try {
    const body = businessVerticalSchema.parse(req.body);
    if (!isBusinessVertical(body.businessVertical)) {
      res.status(400).json({ error: "Invalid business vertical" });
      return;
    }

    const user = await selectBusinessVertical(
      req.auth!.user.id,
      req.auth!.user.tenant.id,
      body.businessVertical,
    );

    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});

authRouter.get("/mail-config", requireAuth, async (req, res, next) => {
  try {
    const mail = req.auth!.user.mailConfig;
    res.json({
      mail: mail ? serializeUserMailConfig(mail) : null,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch("/mail-config", requireAuth, async (req, res, next) => {
  try {
    const body = userMailConfigBodySchema.parse(req.body);
    if (!isMailProviderPresetKey(body.providerPreset)) {
      res.status(400).json({ error: "Invalid provider preset" });
      return;
    }

    const config = resolveMailConfigFromPreset(body.providerPreset, {
      imapHost: body.imapHost,
      imapPort: body.imapPort,
      imapSecure: body.imapSecure,
      smtpHost: body.smtpHost,
      smtpPort: body.smtpPort,
      smtpSecure: body.smtpSecure,
    });

    const mail = await updateUserMailConfigAuthenticated(
      req.auth!.user.id,
      config,
      body.testPassword
        ? { email: req.auth!.user.email, password: body.testPassword }
        : undefined,
    );

    res.json({
      mail: serializeUserMailConfig(mail),
    });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});

authRouter.post("/mail-config/test", requireAuth, async (req, res, next) => {
  try {
    const body = userMailConfigBodySchema.extend({
      testPassword: z.string().min(1),
    }).parse(req.body);

    if (!isMailProviderPresetKey(body.providerPreset)) {
      res.status(400).json({ error: "Invalid provider preset" });
      return;
    }

    const config = resolveMailConfigFromPreset(body.providerPreset, {
      imapHost: body.imapHost,
      imapPort: body.imapPort,
      imapSecure: body.imapSecure,
      smtpHost: body.smtpHost,
      smtpPort: body.smtpPort,
      smtpSecure: body.smtpSecure,
    });

    await updateUserMailConfigAuthenticated(req.auth!.user.id, config, {
      email: req.auth!.user.email,
      password: body.testPassword,
    });

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});
