
export async function POST(request: Request) {
  try {
    const apiKey = process.env.SARVAM_API_KEY;

    if (!apiKey) {
      return Response.json(
        { error: "Sarvam API key is missing." },
        { status: 500 }
      );
    }

    const incomingData = await request.formData();
    const audio = incomingData.get("file");

    if (!(audio instanceof File) || audio.size === 0) {
      return Response.json(
        { error: "Please upload an audio file." },
        { status: 400 }
      );
    }

    const sarvamData = new FormData();
   const audioBlob = new Blob([audio], {
  type: "audio/webm",
});

sarvamData.append(
  "file",
  audioBlob,
  "recording.webm"
);
    sarvamData.append("model", "saaras:v4");
sarvamData.append("mode", "codemix");
sarvamData.append("language_code", "unknown");
sarvamData.append(
  "keyterms",
  JSON.stringify(["Tanvi Bhamare", "Pink Top"])
);

    const response = await fetch(
      "https://api.sarvam.ai/speech-to-text",
      {
        method: "POST",
        headers: {
          "api-subscription-key": apiKey,
        },
        body: sarvamData,
      }
    );

    const result = await response.json();

    if (!response.ok) {
      return Response.json(
        { error: result },
        { status: response.status }
      );
    }

    return Response.json(result);
  } catch (error) {
    console.error("Sarvam error:", error);

    return Response.json(
      { error: "Speech transcription failed." },
      { status: 500 }
    );
  }
}
