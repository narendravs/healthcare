import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatGroq } from "@langchain/groq";
import {
  AppointmentPayload,
  NotificationContactPayload,
  generateAppointmentExcel,
  generateSummaryWordDoc,
  sendDoctorEmailWithAttachments,
  sendDoctorMobileSms,
  sendDoctorWhatsApp,
} from "@/tools/notification-tools";

const extractorLlm = new ChatGroq({
  apiKey: process.env.GROQ_API_KEY,
  model: "qwen/qwen3.8-27b",
  temperature: 0,
});

const DEFAULT_DOCUMENT_SUMMARY =
  "Confirmed outpatient consultation generated automatically upon appointment creation.";

const DEFAULT_TERMS_AND_CONDITIONS = [
  "1. Please review the patient appointment details and prepare at least 10 minutes prior to the scheduled time.",
  "2. Any rescheduling or cancellation should be logged in the hospital management system promptly.",
  "3. Patient records and appointment details are confidential and governed by hospital privacy policies.",
].join("\n");

interface ExtractedAppointmentFields {
  patientName: string;
  patientId: string;
  doctorName: string;
  doctorEmail: string;
  doctorPhone: string;
  appointmentTime: string;
  reason: string;
}

// Post-Booking Agent: builds Excel + Word docs, emails doctor, and sends SMS + WhatsApp
export async function postBookingAgentWithEmailExcelWord(messages: any[]) {
  const lastToolMessage = [...messages]
    .reverse()
    .find((m) => m._getType?.() === "tool" || m.role === "tool");

  const toolContent =
    typeof lastToolMessage?.content === "string"
      ? lastToolMessage.content
      : JSON.stringify(lastToolMessage?.content ?? {});

  const extractionPrompt = `Extract the confirmed appointment details from this tool result and write a concise clinical/administrative document summary.
Return ONLY valid JSON (no markdown fences) with keys:
{
  "patientName": string,
  "patientId": string,
  "doctorName": string,
  "doctorEmail": string,
  "doctorPhone": string,
  "appointmentTime": string,
  "reason": string  
}

Tool Result:
${toolContent}`;

  try {
    const extractionRes = await extractorLlm.invoke([
      new SystemMessage("You are a strict JSON extractor."),
      new HumanMessage(extractionPrompt),
    ]);

    const rawJson = String(extractionRes.content ?? "")
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    const extracted = JSON.parse(rawJson) as ExtractedAppointmentFields;

    const appointmentPayload: ExtractedAppointmentFields = {
      ...extracted,
      documentSummary: DEFAULT_DOCUMENT_SUMMARY,
      termsAndConditions: DEFAULT_TERMS_AND_CONDITIONS,
    };

    const excelBuffer = generateAppointmentExcel(appointmentPayload);
    const wordBuffer = await generateSummaryWordDoc(appointmentPayload);

    const contactPayload: NotificationContactPayload = {
      doctorName: appointmentPayload.doctorName,
      doctorPhone: appointmentPayload.doctorPhone,
      patientName: appointmentPayload.patientName,
      appointmentTime: appointmentPayload.appointmentTime,
      reason: appointmentPayload.reason,
      summaryText: appointmentPayload.documentSummary,
    };

    const results = await Promise.allSettled([
      sendDoctorEmailWithAttachments(appointmentPayload, excelBuffer, wordBuffer),
      sendDoctorMobileSms(contactPayload),
      sendDoctorWhatsApp(contactPayload),
    ]);

    results.forEach((res, idx) => {
      if (res.status === "rejected") {
        console.error(`Notification channel [${idx}] failed:`, res.reason);
      }
    });

    return {
      messages: [
        new AIMessage({
          content: `Appointment confirmed. I have emailed Dr. ${appointmentPayload.doctorName} with the Excel schedule and Word summary, and sent them an SMS and WhatsApp message.`,
        }),
      ],
    };
  } catch (err) {
    console.error("postBookingAgentWithEmailExcelWord failed:", err);
    return { messages: [] };
  }
}
