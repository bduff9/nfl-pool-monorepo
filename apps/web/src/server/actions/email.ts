"use server";

import { db } from "@nfl-pool-monorepo/db/src/kysely";
import { getBrowserLink } from "@nfl-pool-monorepo/transactional/emails";
import { renderCustomEmail, sendCustomEmail } from "@nfl-pool-monorepo/transactional/emails/custom";
import { sendInterestEmail } from "@nfl-pool-monorepo/transactional/emails/interest";

import type { AdminEmailTo } from "@/lib/constants";
import { ActionError, actionClient, adminActionClient } from "@/lib/safe-action";
import { emailPreviewSchema, sendAdminEmailSchema, serverActionResultSchema } from "@/lib/validation";
import "server-only";

import { type } from "arktype";

import { getCurrentSession } from "../loaders/sessions";

type Recipient = { UserEmail: string | null; UserFirstName: string | null };

const getRecipients = async ({
  sendTo,
  userEmail,
  userFirstName,
}: {
  sendTo: (typeof AdminEmailTo)[number];
  userEmail: string | null;
  userFirstName: string | null;
}): Promise<Recipient[]> => {
  if (sendTo === "All") {
    return db
      .selectFrom("Users")
      .select(["UserEmail", "UserFirstName"])
      .where("UserCommunicationsOptedOut", "=", 0)
      .execute();
  }

  if (sendTo === "New") {
    return [{ UserEmail: userEmail, UserFirstName: userFirstName }];
  }

  if (sendTo === "Registered") {
    return db
      .selectFrom("Users")
      .select(["UserEmail", "UserFirstName"])
      .where("UserCommunicationsOptedOut", "=", 0)
      .where("UserDoneRegistering", "=", 1)
      .execute();
  }

  if (sendTo === "Unregistered") {
    return db
      .selectFrom("Users")
      .select(["UserEmail", "UserFirstName"])
      .where("UserCommunicationsOptedOut", "=", 0)
      .where("UserDoneRegistering", "=", 0)
      .execute();
  }

  const exhaustiveCheck: never = sendTo;

  throw new ActionError(`Unhandled sendTo value: ${exhaustiveCheck}`);
};

export const getEmailPreview = adminActionClient
  .inputSchema(emailPreviewSchema)
  .outputSchema(serverActionResultSchema)
  .action(async ({ parsedInput }) => {
    const { emailType, subject, body, preview, sendTo, userEmail = null, userFirstName = null } = parsedInput;

    if (emailType !== "Custom") {
      throw new ActionError(`Invalid email type: ${emailType}`);
    }

    // The preview is the email its first recipient gets, built by the same code that sends it
    const recipients = sendTo ? await getRecipients({ sendTo, userEmail, userFirstName }) : [];
    const to = recipients[0] ?? { UserEmail: null, UserFirstName: null };
    const { fullSubject, html, props, text } = await renderCustomEmail({
      body,
      // The real link holds the id of an email that exists only once it is sent
      browserLink: getBrowserLink("preview"),
      preview,
      subject,
      to,
    });

    return {
      metadata: {
        html,
        recipientCount: recipients.length,
        recipientName: props.userFirstName,
        subject: fullSubject,
        text,
      },
      status: "Success",
    };
  });

export const sendAdminEmail = adminActionClient
  .inputSchema(sendAdminEmailSchema)
  .outputSchema(serverActionResultSchema)
  .action(async ({ parsedInput }) => {
    const { emailType, preview, sendTo, subject, body, userFirstName, userEmail } = parsedInput;
    const users = await getRecipients({ sendTo, userEmail, userFirstName });
    const promises: Promise<void>[] = [];

    for (const to of users) {
      if (emailType === "Custom") {
        promises.push(
          sendCustomEmail({
            body,
            preview,
            subject,
            to,
          }),
        );
      } else if (emailType === "Interest") {
        promises.push(sendInterestEmail(to, false));
      } else if (emailType === "Interest - Final") {
        promises.push(sendInterestEmail(to, true));
      } else {
        const exhaustiveCheck: never = emailType;

        throw new ActionError(`Unhandled emailType value: ${exhaustiveCheck}`);
      }
    }

    const results = await Promise.allSettled(promises);
    const failed = results.filter((result) => result.status === "rejected");

    if (failed.length > 0) {
      console.error("Failed to send some admin emails", {
        failedCount: failed.length,
        reasons: failed.map((result) => result.reason),
        totalCount: results.length,
      });
    }

    return {
      metadata: {
        failedCount: failed.length,
        totalCount: results.length,
      },
      status: "Success",
    };
  });

export const unsubscribe = actionClient
  .inputSchema(
    type({
      email: "string.email",
    }),
  )
  .outputSchema(serverActionResultSchema)
  .action(async ({ parsedInput }) => {
    const { user } = await getCurrentSession();
    const { email } = parsedInput;

    try {
      await db.transaction().execute(async () => {
        await db
          .updateTable("Users")
          .set({
            UserCommunicationsOptedOut: 1,
          })
          .where("UserEmail", "=", email)
          .executeTakeFirstOrThrow();

        await db
          .insertInto("Logs")
          .values({
            LogAction: "UNSUBSCRIBE",
            LogAddedBy: email,
            LogMessage: `${email} has unsubscribed from all communications`,
            LogUpdated: new Date(),
            LogUpdatedBy: email,
            UserID: user?.id,
          })
          .executeTakeFirstOrThrow();
      });
    } catch (error) {
      console.error("Failed to unsubscribe", error);

      if (error instanceof Error) {
        throw error;
      }

      throw new ActionError("Failed to unsubscribe");
    }

    return {
      metadata: {},
      status: "Success",
    };
  });
