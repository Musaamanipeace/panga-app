import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeUserError,
  formatSuccessMessage,
  formatUserError,
  logTechnicalError,
  redactTechnicalText,
} from "../userMessages";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("userMessages (Step 3 production messages)", () => {
  it("formats offline errors with what happened, safety, and next step", () => {
    const desc = describeUserError(new TypeError("Failed to fetch"), {
      action: "save your note",
    });
    expect(desc.kind).toBe("offline");
    expect(desc.message).toContain("You're offline");
    expect(desc.message).toContain("Your work is safe on this device.");
    expect(desc.message).toContain("Reconnect");
  });

  it("formats expired sign-in errors for both account and Drive", () => {
    const account = describeUserError(new Error("JWT expired"), {
      action: "sync your tasks",
      area: "cloud",
    });
    expect(account.kind).toBe("auth_expired");
    expect(account.message).toContain("Your sign-in expired");
    expect(account.message).toContain("safe on this device");
    expect(account.message).toContain("Sign in again");

    const driveErr = new Error("Reconnect Google Drive");
    driveErr.name = "DriveAuthExpiredError";
    const drive = describeUserError(driveErr, {
      action: "upload this photo",
      area: "drive",
    });
    expect(drive.kind).toBe("auth_expired");
    expect(drive.message).toContain("Google Drive sign-in expired");
    expect(drive.message).toContain("Reconnect Google Drive");
  });

  it("formats full storage errors cleanly", () => {
    const quota = new Error("QuotaExceededError: storage quota exceeded");
    quota.name = "QuotaExceededError";
    const desc = describeUserError(quota, { action: "save your draft" });
    expect(desc.kind).toBe("storage_full");
    expect(desc.message).toContain("storage is full");
    expect(desc.message).toContain("still safe");
    expect(desc.message).toContain("Download a JSON backup".replace("Download", "download"));
  });

  it("formats Drive disconnected errors cleanly", () => {
    const desc = describeUserError(new Error("Google Drive not connected"), {
      action: "upload invoice.pdf",
      area: "drive",
    });
    expect(desc.kind).toBe("drive_disconnected");
    expect(desc.message).toContain("Google Drive isn't connected");
    expect(desc.message).toContain("safe on this device");
    expect(desc.message).toContain("Settings");
  });

  it("formats bad AI key errors cleanly without revealing the key", () => {
    const desc = describeUserError(
      new Error("API_KEY_INVALID: sk-1234567890abcdef rejected with 401"),
      { action: "proofread this note", area: "ai" }
    );
    expect(desc.kind).toBe("bad_ai_key");
    expect(desc.message).toContain("AI key wasn't accepted");
    expect(desc.message).toContain("Settings → AI");
    expect(desc.message).not.toContain("sk-1234567890abcdef");
    expect(desc.message).not.toContain("401");
  });

  it("never leaks env var names, stack traces, or bare HTTP codes", () => {
    const envLeak = formatUserError(
      new Error("Missing VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY")
    );
    expect(envLeak).not.toMatch(/VITE_/);
    expect(envLeak).toContain("safe on this device");

    const driveEnvLeak = formatUserError(
      new Error("Set VITE_GOOGLE_CLIENT_ID in your environment")
    );
    expect(driveEnvLeak).not.toMatch(/VITE_/);
    expect(driveEnvLeak).toContain("Google Drive isn't set up");

    const stackLeak = formatUserError(
      new Error('Could not upload (400): {"error":"invalid"}\n    at uploadFile (src/sync/googleDriveMedia.ts:42:11)')
    );
    expect(stackLeak).not.toContain("(400)");
    expect(stackLeak).not.toContain("at uploadFile");
    expect(stackLeak).not.toContain("{");
    expect(stackLeak).toContain("Your work is safe on this device.");
  });

  it("redacts API keys, tokens, emails, env vars, and quoted note text in console logs", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const raw =
      'Failed key=AIzaSyAbCdEfGhIjKlMnOpQrSt sk-proj-999999999999 Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb user@example.com note="My very private secret diary entry about life" VITE_SUPABASE_ANON_KEY';
    const scrubbed = redactTechnicalText(raw);
    expect(scrubbed).not.toContain("AIzaSyAbCdEfGhIjKlMnOpQrSt");
    expect(scrubbed).not.toContain("sk-proj-999999999999");
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(scrubbed).not.toContain("user@example.com");
    expect(scrubbed).not.toContain("secret diary entry");
    expect(scrubbed).not.toContain("VITE_SUPABASE_ANON_KEY");

    logTechnicalError("test.scope", new Error(raw));
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(spy.mock.calls[0]);
    expect(logged).not.toContain("AIzaSyAbCdEfGhIjKlMnOpQrSt");
    expect(logged).not.toContain("secret diary entry");
    expect(logged).not.toContain("user@example.com");
  });

  it("formats result-named success messages", () => {
    expect(formatSuccessMessage("Task added", "Today")).toBe("Task added to Today");
    expect(formatSuccessMessage("Backup downloaded.")).toBe("Backup downloaded");
  });
});
