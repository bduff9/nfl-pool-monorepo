type PreviewAvailability = {
  canPreview: boolean;
  canPreviewHtml: boolean;
  canPreviewSubject: boolean;
  canPreviewText: boolean;
};

export const getPreviewAvailability = ({
  body,
  preview,
  subject,
}: {
  body: string;
  preview: string;
  subject: string;
}): PreviewAvailability => {
  const canPreviewSubject = Boolean(subject);
  const canPreviewText = Boolean(body);

  return {
    // Every field is required for the HTML preview, so any field implies at least one of the other two.
    canPreview: canPreviewSubject || canPreviewText,
    canPreviewHtml: Boolean(body && subject && preview),
    canPreviewSubject,
    canPreviewText,
  };
};

type PreviewContent = {
  html: string;
  recipientNote: string;
  subject: string;
  text: string;
};

/** The last preview from the server, with every part blanked whose fields have since been emptied. */
export const getVisiblePreview = (
  content: PreviewContent,
  payload: { body: string; preview: string; subject: string },
): PreviewContent => {
  const { canPreviewHtml, canPreviewSubject, canPreviewText } = getPreviewAvailability(payload);

  return {
    html: canPreviewHtml ? content.html : "",
    recipientNote: canPreviewHtml ? content.recipientNote : "",
    subject: canPreviewSubject ? content.subject : "",
    text: canPreviewText ? content.text : "",
  };
};
