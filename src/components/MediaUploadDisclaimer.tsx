interface MediaUploadDisclaimerProps {
  variant: 'hero' | 'rail';
}

const PROHIBITED_USE_URL =
  'https://policies.google.com/terms/generative-ai/use-policy';
const GEMINI_TERMS_URL = 'https://ai.google.dev/gemini-api/terms';

export function MediaUploadDisclaimer({ variant }: MediaUploadDisclaimerProps) {
  return (
    <div className={`upload-disclaimer upload-disclaimer-${variant}`}>
      <p>
        By using this feature, you confirm that you have the necessary rights to any content that you upload. Do not generate content that infringes on others’ intellectual property or privacy rights. Your use of this generative AI service is subject to our{' '}
        <a
          href={PROHIBITED_USE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="disclaimer-link"
        >
          Prohibited Use Policy
        </a>
        .
      </p>
      <p>
        Please note that uploads, including those from Google Workspace, may be used to develop and improve Google products and services in accordance with our{' '}
        <a
          href={GEMINI_TERMS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="disclaimer-link"
        >
          terms
        </a>
        .
      </p>
    </div>
  );
}
