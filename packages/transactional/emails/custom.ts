import { EMAIL_SUBJECT_PREFIX } from "../src/constants";
import { getBaseEmailClass, getBrowserLink, getUnsubscribeLink, sendEmail, updateEmailClass } from ".";
import { getHtml, getPlainText } from "./templates/CustomEmail";

type CustomEmailRecipient = { UserEmail: string | null; UserFirstName: string | null };

type RenderedCustomEmail = {
  fullSubject: string;
  html: string;
  props: Parameters<typeof getHtml>[0];
  text: string;
};

/**
 * Everything one recipient receives. Sending and the admin preview both come through here, so the preview cannot
 * drift from the email that is sent.
 */
export const renderCustomEmail = async ({
  body,
  browserLink,
  preview,
  subject,
  to,
}: {
  body: string;
  browserLink: string;
  preview: string;
  subject: string;
  to: CustomEmailRecipient;
}): Promise<RenderedCustomEmail> => {
  const props = {
    browserLink,
    html: body,
    preview,
    subject,
    unsubscribeLink: getUnsubscribeLink(to.UserEmail ? [to.UserEmail] : []),
    userFirstName: to.UserFirstName || "player",
  };
  const [html, text] = await Promise.all([getHtml(props), getPlainText(props)]);

  return { fullSubject: `${EMAIL_SUBJECT_PREFIX}${subject}`, html, props, text };
};

export const sendCustomEmail = async ({
  body,
  preview,
  subject,
  to,
}: {
  body: string;
  preview: string;
  subject: string;
  to: CustomEmailRecipient;
}): Promise<void> => {
  if (!to.UserEmail) {
    throw new Error("No email address provided");
  }

  const sendTo = [to.UserEmail];
  const emailId = await getBaseEmailClass({ to: sendTo, type: "custom" });
  const { html, props, text } = await renderCustomEmail({
    body,
    browserLink: getBrowserLink(emailId),
    preview,
    subject,
    to,
  });

  try {
    await sendEmail({
      html,
      subject,
      text,
      to: sendTo,
    });
  } catch (error) {
    console.error("Failed to send custom email: ", {
      error,
      props,
      to,
      type: "custom",
    });
  }

  await updateEmailClass({
    emailId,
    html,
    subject,
    text,
  });
};
