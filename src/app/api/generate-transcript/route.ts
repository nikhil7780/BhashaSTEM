import { NextRequest, NextResponse } from 'next/server';
import { generateTranscript } from '@/ai/flows/generate-transcript';

export const maxDuration = 60; // Allow 60s for Gemini processing

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const { fileUrl, targetLanguage } = body;

        if (!fileUrl || !targetLanguage) {
            return NextResponse.json(
                { error: 'fileUrl and targetLanguage are required' },
                { status: 400 }
            );
        }

        console.log(`Starting transcription for: ${fileUrl} in ${targetLanguage}`);
        const result = await generateTranscript({ fileUrl, targetLanguage });

        return NextResponse.json(result);
    } catch (error: any) {
        console.error('Transcription API error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to generate transcript' },
            { status: 500 }
        );
    }
}
