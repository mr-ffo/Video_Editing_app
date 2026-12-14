export interface AwsConfig {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  bucketName?: string;
  functionName?: string;
  serveUrl?: string;
}

/**
 * Safely resolves AWS credentials and Remotion Lambda configuration from environment variables.
 * Never called on the client side.
 */
export const getAwsConfig = (): AwsConfig => {
  const clean = (val?: string) => (val ? val.trim() : "");

  const accessKeyId =
    clean(process.env.REMOTION_AWS_ACCESS_KEY_ID) ||
    clean(process.env.AWS_ACCESS_KEY_ID);

  const secretAccessKey =
    clean(process.env.REMOTION_AWS_SECRET_ACCESS_KEY) ||
    clean(process.env.AWS_SECRET_ACCESS_KEY);

  const region =
    clean(process.env.REMOTION_AWS_REGION) ||
    clean(process.env.AWS_REGION) ||
    "us-east-1";

  const bucketName = clean(process.env.REMOTION_BUCKET_NAME) || undefined;
  const functionName = clean(process.env.REMOTION_FUNCTION_NAME) || undefined;
  let serveUrl = clean(process.env.REMOTION_SERVE_URL) || undefined;

  if (serveUrl && /^ttps?:\/\//i.test(serveUrl) && !/^https?:\/\//i.test(serveUrl)) {
    serveUrl = `h${serveUrl}`;
  }

  return {
    accessKeyId,
    secretAccessKey,
    region,
    bucketName,
    functionName,
    serveUrl,
  };
};

export const hasAwsCredentials = (): boolean => {
  const config = getAwsConfig();
  return Boolean(config.accessKeyId && config.secretAccessKey);
};
