"use client";

/*******************************************************************************
 * NFL Confidence Pool FE - the frontend implementation of an NFL confidence pool.
 * Copyright (C) 2015-present Brian Duffey
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see {http://www.gnu.org/licenses/}.
 * Home: https://asitewithnoname.com/
 */

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@nfl-pool-monorepo/ui/components/tabs";

import type { AdminEmailTo, AdminEmailType } from "@/lib/constants";
import { getEmailPreview } from "@/server/actions/email";
import "client-only";

import { useAction } from "next-safe-action/hooks";
import { type FC, type SyntheticEvent, useCallback, useEffect, useState } from "react";

import { onActionError } from "@/lib/actionErrorToast";

import { getPreviewAvailability, getVisiblePreview } from "./previewAvailability";

type Props = {
  emailType: (typeof AdminEmailType)[number];
  payload: {
    body: string;
    preview: string;
    subject: string;
  };
  sendTo: (typeof AdminEmailTo)[number] | undefined;
  userEmail: string | null | undefined;
  userFirstName: string | null | undefined;
};

type PreviewTabsProps = {
  html: string;
  recipientNote: string;
  subject: string;
  text: string;
};

const getRecipientNote = (recipientName: string, recipientCount: number): string => {
  if (recipientCount === 0) {
    return `Greeting shown for "${recipientName}", the name used when a recipient has none. Choose who to send to and it becomes a real recipient.`;
  }

  if (recipientCount === 1) {
    return `Shown exactly as ${recipientName}, the only recipient, will get it.`;
  }

  return `Shown exactly as ${recipientName}, the first of ${recipientCount} recipients, will get it. Only the greeting name and unsubscribe link differ for the others.`;
};

// Long enough that typing does not ask the server for a new preview on every key
const PREVIEW_DELAY_MS = 400;

type PreviewFrameProps = {
  html: string;
};

// The email is a whole document with its own styles, so it gets its own frame: the app's theme cannot recolor it and
// its styles cannot leak into the app. The sandbox runs no scripts and opens no links.
const PreviewFrame: FC<PreviewFrameProps> = ({ html }) => {
  const [height, setHeight] = useState(0);

  const fitToContent = useCallback((event: SyntheticEvent<HTMLIFrameElement>): void => {
    setHeight(event.currentTarget.contentDocument?.documentElement.scrollHeight ?? 0);
  }, []);

  return (
    <iframe
      className="w-full min-h-96 rounded-md bg-white"
      onLoad={fitToContent}
      sandbox="allow-same-origin"
      srcDoc={html.replace("<head>", '<head><base target="_blank">')}
      style={{ height }}
      title="Email preview"
    />
  );
};

const PreviewTabs: FC<PreviewTabsProps> = ({ html, recipientNote, subject, text }) => (
  <div className="w-full bg-card p-2 rounded-md border">
    <Tabs className="w-full" defaultValue="html">
      <TabsList className="grid w-full grid-cols-3">
        <TabsTrigger value="html">HTML</TabsTrigger>
        <TabsTrigger value="subject">Subject</TabsTrigger>
        <TabsTrigger value="text">Text</TabsTrigger>
      </TabsList>
      <TabsContent value="html">
        {html ? (
          <PreviewFrame html={html} />
        ) : (
          <p className="p-4 text-center text-muted-foreground">
            Fill in the subject, preview and body to see the email.
          </p>
        )}
      </TabsContent>
      <TabsContent value="subject">
        <div>{subject}</div>
      </TabsContent>
      <TabsContent value="text">
        <div className="whitespace-pre-wrap">{text}</div>
      </TabsContent>
    </Tabs>
    {recipientNote ? <p className="px-2 pt-2 text-sm text-muted-foreground">{recipientNote}</p> : null}
  </div>
);

type EmailPreview = {
  html: string;
  recipientNote: string;
  subject: string;
  text: string;
};

const EMPTY_PREVIEW: EmailPreview = { html: "", recipientNote: "", subject: "", text: "" };

// Asks the server for the email as it will be sent, shortly after the last change to anything that shapes it
const useEmailPreview = ({ emailType, payload, sendTo, userEmail, userFirstName }: Props): EmailPreview => {
  const { body, preview, subject } = payload;
  const [emailPreview, setEmailPreview] = useState<EmailPreview>(EMPTY_PREVIEW);
  const { executeAsync: fetchPreview } = useAction(getEmailPreview, {
    onError: onActionError,
  });
  const { canPreview } = getPreviewAvailability(payload);

  useEffect((): (() => void) => {
    let isStale = false;

    const showPreview = (metadata: Record<string, string | number | boolean> | undefined): void => {
      if (isStale || !metadata) {
        return;
      }

      setEmailPreview({
        html: String(metadata.html),
        recipientNote: getRecipientNote(String(metadata.recipientName), Number(metadata.recipientCount)),
        subject: String(metadata.subject),
        text: String(metadata.text),
      });
    };

    const timer = canPreview
      ? setTimeout(() => {
          fetchPreview({ body, emailType, preview, sendTo, subject, userEmail, userFirstName }).then((result) =>
            showPreview(result?.data?.metadata),
          );
        }, PREVIEW_DELAY_MS)
      : undefined;

    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [canPreview, body, preview, subject, emailType, sendTo, userEmail, userFirstName, fetchPreview]);

  return emailPreview;
};

const PreviewAdminEmail: FC<Props> = (props) => (
  <PreviewTabs {...getVisiblePreview(useEmailPreview(props), props.payload)} />
);

export default PreviewAdminEmail;
