"use client";

import * as React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("Critical global error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 flex items-center justify-center p-4 font-sans antialiased">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl shadow-lg p-6 sm:p-8 text-center space-y-5">
          <div className="mx-auto h-12 w-12 rounded-full bg-red-50 border border-red-200 flex items-center justify-center text-red-600 font-bold text-lg">
            !
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-slate-900">Unable to load page</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              An unexpected error occurred. Your clinic data is safe. Please reload the page to continue.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => reset()}
              className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-[#1a76d1] hover:bg-[#1560aa] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="w-full sm:w-auto px-5 py-2.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 text-sm font-semibold transition-colors cursor-pointer"
            >
              Go to Home
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
