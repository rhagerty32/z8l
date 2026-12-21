import { BrowserWindow, dialog, shell } from "electron";
import { timedFetch } from "./fetchTimeout.js";
import { buildRfc822 } from "./gmailOutgoing.js";
import type { GmailAPIClient } from "./gmailApi.js";
import { runUnsubscribe, type Mailto, type UnsubscribeResult } from "./unsubscribe.js";
import type { Account, Message } from "./types.js";

export type UnsubscribePayload = {
  conversationID: string;
  messageID?: string;
  /** Link the renderer found in the message body. Used only when the headers give nothing else. */
  bodyLink?: string;
};

/** Wire `runUnsubscribe` to Electron: native confirm, the system browser, Gmail send. */
export async function unsubscribeMessage(args: {
  message: Message | undefined;
  bodyLink?: string;
  sender: string;
  account: Account | null;
  withSendClient: <T>(fn: (client: GmailAPIClient) => Promise<T>) => Promise<T>;
}): Promise<UnsubscribeResult> {
  return runUnsubscribe(args.message?.unsubscribe, args.bodyLink, args.sender, {
    fetchImpl: (input, init) => timedFetch(input as string | URL, init),
    confirmMailto: async (mailto: Mailto) => {
      const window = BrowserWindow.getFocusedWindow() ?? undefined;
      const options = {
        type: "question" as const,
        buttons: ["Send", "Cancel"],
        defaultId: 0,
        cancelId: 1,
        message: `Send an unsubscribe email to ${mailto.to}?`,
        detail: `${args.sender} did not offer one-click unsubscribe. z8l will send this from your account.\n\nSubject: ${mailto.subject}\n\n${mailto.body}`,
      };
      const result = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
      return result.response === 0;
    },
    sendMailto: async (mailto: Mailto) => {
      const account = args.account;
      if (!account) throw new Error("Not signed in to Gmail.");
      const rfc822 = buildRfc822({
        fromName: account.displayName,
        fromEmail: account.email,
        to: [mailto.to],
        cc: [],
        bcc: [],
        subject: mailto.subject,
        body: mailto.body,
        attachments: [],
      });
      await args.withSendClient((client) => client.sendMessage(rfc822));
    },
    openExternal: (url) => shell.openExternal(url),
  });
}
