import * as XLSX from "xlsx";
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";
import nodemailer from "nodemailer";
import twilio from "twilio";

export interface AppointmentPayload {
  patientName: string;
  patientId: string;
  doctorName: string;
  doctorEmail: string;
  doctorPhone: string;
  appointmentTime: string;
  reason: string;
  documentSummary: string;
  termsAndConditions?: string;
}

export interface NotificationContactPayload {
  doctorName: string;
  doctorPhone: string; // E.164 format, e.g., "+919876543210"
  patientName: string;
  appointmentTime: string;
  reason: string;
  summaryText: string;
}

function getTwilioClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID!, process.env.TWILIO_AUTH_TOKEN!);
}

const DEFAULT_TERMS = [
  "1. Please review the patient appointment details and arrive or prepare at least 10 minutes prior to the scheduled time.",
  "2. Any rescheduling or cancellation should be logged in the hospital management system promptly.",
  "3. Patient records and appointment details are confidential and governed by hospital privacy and HIPAA/data-protection policies.",
];

// 1. Excel (.xlsx) with appointment details table
export function generateAppointmentExcel(data: AppointmentPayload): Buffer {
  const rows = [
    {
      "Patient Name": data.patientName,
      "Patient ID": data.patientId,
      "Doctor Name": data.doctorName,
      "Appointment Time": data.appointmentTime,
      "Reason for Visit": data.reason,
      Status: "Confirmed",
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Appointment Details");

  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

// 2. Microsoft Word (.docx) with summary + terms and conditions
export async function generateSummaryWordDoc(data: AppointmentPayload): Promise<Buffer> {
  const termsText = data.termsAndConditions?.trim() || DEFAULT_TERMS.join("\n");

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: "Appointment Summary & Terms and Conditions",
            heading: HeadingLevel.HEADING_1,
          }),
          new Paragraph({
            children: [new TextRun({ text: "Doctor: ", bold: true }), new TextRun(data.doctorName)],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: `Patient: ${data.patientName} (ID: ${data.patientId})`,
                bold: true,
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: "Scheduled Time: ", bold: true }),
              new TextRun(data.appointmentTime),
            ],
          }),
          new Paragraph({
            text: "Summary",
            heading: HeadingLevel.HEADING_2,
          }),
          ...data.documentSummary
            .split("\n")
            .filter(Boolean)
            .map((line) => new Paragraph(line)),
          new Paragraph({
            text: "Terms and Conditions",
            heading: HeadingLevel.HEADING_2,
          }),
          ...termsText
            .split("\n")
            .filter(Boolean)
            .map((line) => new Paragraph(line)),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

// 3. Send email with both Excel and Word attachments
export async function sendDoctorEmailWithAttachments(
  data: AppointmentPayload,
  excelBuffer: Buffer,
  wordBuffer: Buffer
) {
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const safePatientName = data.patientName.replace(/\s+/g, "_");

  await transporter.sendMail({
    from: process.env.SMTP_USER,
    to: data.doctorEmail,
    subject: `Appointment Confirmed: ${data.patientName} (${data.appointmentTime})`,
    html: `
      <p>Hello Dr. ${data.doctorName},</p>
      <p>A new appointment has been confirmed for <strong>${data.patientName}</strong> at <strong>${data.appointmentTime}</strong>.</p>
      <p>Please find attached:</p>
      <ul>
        <li><strong>Excel sheet:</strong> Appointment details table</li>
        <li><strong>Word document:</strong> Summary and terms &amp; conditions</li>
      </ul>
    `,
    attachments: [
      {
        filename: `appointment_${safePatientName}.xlsx`,
        content: excelBuffer,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
      {
        filename: `summary_terms_${safePatientName}.docx`,
        content: wordBuffer,
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    ],
  });
}

// 4. Send Mobile SMS notification to doctor's mobile number
export async function sendDoctorMobileSms(data: NotificationContactPayload) {
  if (!data.doctorPhone || !process.env.TWILIO_SMS_NUMBER) return;
  const client = getTwilioClient();

  await client.messages.create({
    from: process.env.TWILIO_SMS_NUMBER!, // E.g., "+14155550199"
    to: data.doctorPhone,
    body: `Hospital Alert: Appointment confirmed for ${data.patientName} with Dr. ${data.doctorName} at ${data.appointmentTime}. Reason: ${data.reason}`,
  });
}

// 5. Send WhatsApp notification to doctor's mobile number
export async function sendDoctorWhatsApp(data: NotificationContactPayload) {
  if (!data.doctorPhone || !process.env.TWILIO_WHATSAPP_NUMBER) return;
  const client = getTwilioClient();

  await client.messages.create({
    from: `whatsapp:${process.env.TWILIO_WHATSAPP_NUMBER!}`, // E.g., "whatsapp:+14155238886"
    to: `whatsapp:${data.doctorPhone}`,
    body: `*New Appointment Confirmed*\n\n*Patient:* ${data.patientName}\n*Time:* ${data.appointmentTime}\n*Reason:* ${data.reason}\n\n*Summary:*\n${data.summaryText}`,
  });
}
