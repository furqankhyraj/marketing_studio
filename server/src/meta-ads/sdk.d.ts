// Minimal types for the parts of facebook-nodejs-business-sdk we use (the package ships no TypeScript types).
declare module "facebook-nodejs-business-sdk" {
  export class FacebookAdsApi {
    constructor(accessToken: string, locale?: string, crashLog?: boolean);
    static readonly VERSION: string;
    static readonly SDK_VERSION: string;
    call(method: "GET" | "POST" | "DELETE", path: string[], params?: Record<string, unknown>, files?: Record<string, unknown>, useMultipartFormData?: boolean): Promise<any>;
    setDebug(flag: boolean): FacebookAdsApi;
  }
  export class FacebookRequestError extends Error {
    status?: number;
    response?: any;
    headers?: Record<string, string>;
  }
  const sdk: { FacebookAdsApi: typeof FacebookAdsApi; FacebookRequestError: typeof FacebookRequestError };
  export default sdk;
}
