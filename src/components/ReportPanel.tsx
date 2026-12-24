import React, { useEffect, useState, useMemo } from 'react';
import { supabase, StudentValidation } from '../../supabase';
import { toast } from 'react-hot-toast';
import { 
  Download, 
  Table as TableIcon, 
  Search,
  RefreshCcw,
  Loader2,
  Eye,
  X,
  FileText,
  Clock
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { cn, formatDate, formatTime } from '../utils';
import { motion, AnimatePresence } from 'motion/react';
import { ValidationHistoryModal } from './ValidationHistoryModal';

interface BatchSummary {
  center_code: string;
  batch_code: string;
  total_students: number;
  validated: number;
  revalidated: number;
  pending: number;
  absent: number;
  rejected: number;
  latest_timestamp: string;
  assigned_ae: string;
  validated_by: string;
  batch_start_date: string;
  program_name: string;
  visit_count?: number;
  total_absent_count?: number;
}

interface StudentAttemptBreakdown {
  totalAttempts: number;
  validatedCount: number;
  validatedAttempts: string;
  revalidatedCount: number;
  revalidatedAttempts: string;
  absentCount: number;
  absentAttempts: string;
  rejectedCount: number;
  rejectedAttempts: string;
}

const getStudentAttemptBreakdown = (v: any): StudentAttemptBreakdown => {
  const history: any[] = Array.isArray(v.validation_history)
    ? v.validation_history.filter((h: any) => h && h.validated_by && h.validated_by !== 'N/A' && h.remarks !== 'Initial state')
    : [];

  const validated: number[] = [];
  const revalidated: number[] = [];
  const absent: number[] = [];
  const rejected: number[] = [];

  if (history.length > 0) {
    history.forEach((h: any, idx: number) => {
      const attemptNum = Number(h.attempt_number) || (idx + 1);
      const st = (h.status || '').toLowerCase().trim();
      if (st === 'validated') validated.push(attemptNum);
      else if (st === 'revalidated') revalidated.push(attemptNum);
      else if (st === 'absent') absent.push(attemptNum);
      else if (st === 'rejected') rejected.push(attemptNum);
    });
  } else if (v.status && v.status !== 'Pending') {
    const attemptNum = 1;
    const st = (v.status || '').toLowerCase().trim();
    if (st === 'validated') validated.push(attemptNum);
    else if (st === 'revalidated') revalidated.push(attemptNum);
    else if (st === 'absent') absent.push(attemptNum);
    else if (st === 'rejected') rejected.push(attemptNum);
  }

  const formatAttempts = (arr: number[]) => {
    if (!arr || arr.length === 0) return '';
    return arr.length === 1 ? `Attempt ${arr[0]}` : `Attempt ${arr.join(', ')}`;
  };

  const totalAttempts = history.length > 0 ? history.length : (v.status && v.status !== 'Pending' ? 1 : 0);
  const computedAbsentCount = absent.length > 0 
    ? absent.length 
    : (v.absent_count !== undefined && v.absent_count !== null ? Number(v.absent_count) : (v.status === 'Absent' ? 1 : 0));

  return {
    totalAttempts,
    validatedCount: validated.length,
    validatedAttempts: formatAttempts(validated),
    revalidatedCount: revalidated.length,
    revalidatedAttempts: formatAttempts(revalidated),
    absentCount: computedAbsentCount,
    absentAttempts: formatAttempts(absent),
    rejectedCount: rejected.length,
    rejectedAttempts: formatAttempts(rejected)
  };
};

const calculateDaysSince = (startDateStr: string) => {
  if (!startDateStr) return 'N/A';
  const start = new Date(startDateStr);
  if (isNaN(start.getTime())) return 'N/A';
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  start.setHours(0, 0, 0, 0);
  
  const diffTime = today.getTime() - start.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)); 
  return diffDays.toString();
};

const safeFormatDate = (value: any): string => {
  if (!value) return 'N/A';
  const d = new Date(value);
  return isNaN(d.getTime()) ? 'N/A' : formatDate(d);
};

const safeFormatTime = (value: any): string => {
  if (!value) return 'N/A';
  const d = new Date(value);
  return isNaN(d.getTime()) ? 'N/A' : formatTime(d);
};

const sanitizeFileName = (name: string): string =>
  String(name || 'Report').replace(/[^a-zA-Z0-9_-]/g, '_');

export function ReportPanel() {
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [programFilter, setProgramFilter] = useState<string>('All');
  const [validatedByFilter, setValidatedByFilter] = useState<string>('All');
  const [summaryData, setSummaryData] = useState<BatchSummary[]>([]);
  
  const [selectedBatch, setSelectedBatch] = useState<string | null>(null);
  const [selectedBatchDetails, setSelectedBatchDetails] = useState<any[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [exportingDetails, setExportingDetails] = useState(false);

  const [selectedBatchesForExport, setSelectedBatchesForExport] = useState<Set<string>>(new Set());
  const [historyModalStudent, setHistoryModalStudent] = useState<any | null>(null);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/batch_summary${forceRefresh ? '?refresh=true' : ''}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setSummaryData(data);
          if (forceRefresh) {
            toast.success('Reports updated with latest data');
          }
          return;
        }
      }

      // Fallback in case of server error
      const fallbackRes = await fetch('/api/batch_data');
      if (fallbackRes.ok) {
        const bData = await fallbackRes.json();
        toast('Loaded using fallback connection');
      }
    } catch (error: any) {
      toast.error('Error loading reports summary');
      console.error('Error fetching reports summary:', error);
    } finally {
      setLoading(false);
    }
  };

  const openBatchDetails = async (batchCode: string, centerCode?: string) => {
    setSelectedBatch(batchCode);
    setDetailsLoading(true);
    setSelectedBatchDetails([]);
    try {
      const res = await fetch(`/api/reports/batch_details?batch_code=${encodeURIComponent(batchCode)}${centerCode ? `&center_code=${encodeURIComponent(centerCode)}` : ''}`);
      if (!res.ok) throw new Error('Failed to fetch batch details');
      const data = await res.json();
      setSelectedBatchDetails(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error('Error loading batch details:', err);
      toast.error('Failed to load student verification details');
    } finally {
      setDetailsLoading(false);
    }
  };

  const getFormattedData = (data: any[]) => {
    return data.map(v => {
      const breakdown = getStudentAttemptBreakdown(v);
      return {
        'Student Code': v.student_code,
        'Student Name': v.student_name,
        'Batch Code': v.batch_code,
        'Center Code': v.center_code,
        'Program Name': v.program_name || 'N/A',
        'Education Qualification': v.education_qualification || 'N/A',
        'Batch Start Date': v.batch_start_date || 'N/A',
        'Days Since Batch Start': calculateDaysSince(v.batch_start_date),
        'Mic': v.mic_on ? 'Turned On' : 'Not Turn On',
        'Camera': v.video_on ? 'Turned On' : 'Not Turn On',
        'Validation Status': v.status,
        'Validation Visit Against Student': v.visit_count || 1,
        'Validation Attempts Against Batch': breakdown.totalAttempts,
        'Validation Count': breakdown.validatedCount,
        'Validated in Attempt': breakdown.validatedAttempts,
        'Revalidation Count': breakdown.revalidatedCount,
        'Revalidated in Attempt': breakdown.revalidatedAttempts,
        'Absent Count': breakdown.absentCount,
        'Absent in Attempt': breakdown.absentAttempts,
        'Rejection Count': breakdown.rejectedCount,
        'Rejected in Attempt': breakdown.rejectedAttempts,
        'Validation Type': v.validation_type || 'N/A',
        'Recording Link': v.recording_link || 'N.A.',
        'Remarks': v.remarks || 'N/A',
        'Aligned AE': v.ae_name || 'N/A',
        'Validated By': v.validated_by || 'N/A',
        'Date': v.created_at ? formatDate(v.created_at) : 'N/A',
        'Time': v.created_at ? formatTime(v.created_at) : 'N/A'
      };
    });
  };

  const handleExportExcel = (dataToExport: any[], fileName: string) => {
    const ws = XLSX.utils.json_to_sheet(getFormattedData(dataToExport));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    XLSX.writeFile(wb, `${fileName}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleExportCSV = (dataToExport: any[], fileName: string) => {
    const ws = XLSX.utils.json_to_sheet(getFormattedData(dataToExport));
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `${fileName}_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPDF = (dataToExport: any[], fileName: string) => {
    if (!Array.isArray(dataToExport) || dataToExport.length === 0) {
      toast.error('No records available to export');
      return;
    }

    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'pt',
        format: 'a2'
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const generatedAt = `${formatDate(new Date())} ${formatTime(new Date())}`;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(15, 23, 42);
      doc.text(`Student Audit Report - ${fileName.replace(/_/g, ' ')}`, 20, 30);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text(`Total Records: ${dataToExport.length}   |   Generated: ${generatedAt}`, 20, 46);

      const tableData = dataToExport.map(v => {
        const breakdown = getStudentAttemptBreakdown(v);
        return [
          v.student_code ?? 'N/A',
          v.student_name ?? 'N/A',
          v.batch_code ?? 'N/A',
          v.center_code ?? 'N/A',
          v.program_name || 'N/A',
          v.education_qualification || 'N/A',
          v.batch_start_date || 'N/A',
          calculateDaysSince(v.batch_start_date),
          v.mic_on ? 'Turned On' : 'Not Turn On',
          v.video_on ? 'Turned On' : 'Not Turn On',
          v.status || 'Pending',
          String(v.visit_count || 1),
          String(breakdown.totalAttempts),
          String(breakdown.validatedCount),
          breakdown.validatedAttempts || '-',
          String(breakdown.revalidatedCount),
          breakdown.revalidatedAttempts || '-',
          String(breakdown.absentCount),
          breakdown.absentAttempts || '-',
          String(breakdown.rejectedCount),
          breakdown.rejectedAttempts || '-',
          v.validation_type || 'N/A',
          v.recording_link || 'N.A.',
          v.remarks || 'N/A',
          v.ae_name || 'N/A',
          v.validated_by || 'N/A',
          safeFormatDate(v.created_at),
          safeFormatTime(v.created_at)
        ];
      });

      autoTable(doc, {
        startY: 58,
        head: [[
          'Student Code',
          'Student Name',
          'Batch Code',
          'Center Code',
          'Program Name',
          'Education Qual.',
          'Batch Start Date',
          'Days Since Start',
          'Mic',
          'Camera',
          'Validation Status',
          'Validation Visit Against Student',
          'Validation Attempts Against Batch',
          'Validation Count',
          'Validated In Attempt',
          'Revalidation Count',
          'Revalidated In Attempt',
          'Absent Count',
          'Absent In Attempt',
          'Rejection Count',
          'Rejected In Attempt',
          'Validation Type',
          'Recording Link',
          'Remarks',
          'Aligned AE',
          'Validated By',
          'Date',
          'Time'
        ]],
        body: tableData,
        theme: 'grid',
        tableWidth: 'auto',
        margin: { top: 58, left: 20, right: 20, bottom: 30 },
        styles: {
          fontSize: 6.5,
          cellPadding: 3,
          overflow: 'linebreak',
          valign: 'middle',
          textColor: [30, 41, 59],
          lineColor: [203, 213, 225],
          lineWidth: 0.5
        },
        headStyles: {
          fillColor: [13, 148, 136],
          textColor: [255, 255, 255],
          fontSize: 6.5,
          fontStyle: 'bold',
          halign: 'center',
          valign: 'middle'
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        },
        columnStyles: {
          7: { halign: 'center' },
          8: { halign: 'center' },
          9: { halign: 'center' },
          10: { halign: 'center' },
          11: { halign: 'center' },
          12: { halign: 'center' },
          13: { halign: 'center' },
          14: { halign: 'center' },
          15: { halign: 'center' },
          16: { halign: 'center' },
          17: { halign: 'center' },
          18: { halign: 'center' },
          19: { halign: 'center' },
          20: { halign: 'center' },
          21: { halign: 'center' },
          22: { cellWidth: 130 },
          26: { halign: 'center' },
          27: { halign: 'center' }
        }
      });

      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(`Page ${i} of ${pageCount}`, pageWidth - 20, pageHeight - 12, { align: 'right' });
      }

      doc.save(`${sanitizeFileName(fileName)}_${new Date().toISOString().split('T')[0]}.pdf`);
      toast.success('PDF report downloaded successfully');
    } catch (err: any) {
      console.error('Error exporting detailed PDF:', err);
      toast.error(err?.message || 'Failed to export PDF report');
    }
  };

  const uniquePrograms = useMemo(() => {
    const programs = new Set<string>();
    summaryData.forEach(s => {
      if (s.program_name) {
        programs.add(s.program_name);
      }
    });
    return Array.from(programs).sort();
  }, [summaryData]);

  const uniqueValidatedBy = useMemo(() => {
    const users = new Set<string>();
    summaryData.forEach(s => {
      if (s.validated_by) {
        s.validated_by.split(',').forEach(u => {
          const trimmed = u.trim();
          if (trimmed) users.add(trimmed);
        });
      }
    });
    return Array.from(users).sort();
  }, [summaryData]);

  const filteredSummary = summaryData.filter(s => {
    const matchesSearch = s.center_code.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          s.batch_code.toLowerCase().includes(searchTerm.toLowerCase());
                          
    if (!matchesSearch) return false;
    
    if (programFilter !== 'All' && s.program_name !== programFilter) return false;
    if (validatedByFilter !== 'All' && (!s.validated_by || !s.validated_by.toLowerCase().includes(validatedByFilter.toLowerCase()))) return false;

    if (statusFilter === 'All') return true;
    if (statusFilter === 'Validated') return s.validated > 0;
    if (statusFilter === 'ReValidated') return s.revalidated > 0;
    if (statusFilter === 'Pending') return s.pending > 0;
    if (statusFilter === 'Absent') return s.absent > 0;
    if (statusFilter === 'Rejected') return s.rejected > 0;
    
    return true;
  });

  const selectedBatchData = selectedBatchDetails;

  const handleExportSelectedBatchesDetailedExcel = async () => {
    if (selectedBatchesForExport.size === 0) {
      toast.error('Please select at least one batch to export');
      return;
    }
    setExportingDetails(true);
    const toastId = toast.loading(`Preparing detailed records for ${selectedBatchesForExport.size} batches...`);
    try {
      const res = await fetch('/api/reports/detailed_export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchCodes: Array.from(selectedBatchesForExport) })
      });
      if (!res.ok) throw new Error('Failed to fetch detailed records');
      const records = await res.json();
      handleExportExcel(records, `Student_Audit_Logs_${selectedBatchesForExport.size}_Batches`);
      toast.success(`Exported ${records.length} student records successfully!`, { id: toastId });
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to export detailed audit records', { id: toastId });
    } finally {
      setExportingDetails(false);
    }
  };

  const handleExportSummaryExcel = () => {
    if (selectedBatchesForExport.size === 0) {
      toast.error('Please select at least one batch to export');
      return;
    }
    const dataToExport = summaryData
      .filter(s => selectedBatchesForExport.has(s.batch_code))
      .map(s => ({
        'Center Code': s.center_code,
        'Batch Code': s.batch_code,
        'Program Name': s.program_name || 'N/A',
        'Batch Start Date': s.batch_start_date || 'N/A',
        'Days Since Batch Start': calculateDaysSince(s.batch_start_date),
        'Total Students': s.total_students,
        'Validated': s.validated,
        'Revalidated': s.revalidated,
        'Pending': s.pending,
        'Absent': s.absent,
        'Rejected': s.rejected,
        'Aligned AE': s.assigned_ae,
        'Validated By': s.validated_by,
        'Date': s.latest_timestamp ? formatDate(s.latest_timestamp) : 'N/A',
        'Time': s.latest_timestamp ? formatTime(s.latest_timestamp) : 'N/A'
      }));
    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "BatchSummary");
    XLSX.writeFile(wb, `Batch_Summary_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleExportSummaryCSV = () => {
    if (selectedBatchesForExport.size === 0) {
      toast.error('Please select at least one batch to export');
      return;
    }
    const dataToExport = summaryData
      .filter(s => selectedBatchesForExport.has(s.batch_code))
      .map(s => ({
        'Center Code': s.center_code,
        'Batch Code': s.batch_code,
        'Program Name': s.program_name || 'N/A',
        'Batch Start Date': s.batch_start_date || 'N/A',
        'Days Since Batch Start': calculateDaysSince(s.batch_start_date),
        'Total Students': s.total_students,
        'Validated': s.validated,
        'Revalidated': s.revalidated,
        'Pending': s.pending,
        'Absent': s.absent,
        'Rejected': s.rejected,
        'Aligned AE': s.assigned_ae,
        'Validated By': s.validated_by,
        'Date': s.latest_timestamp ? formatDate(s.latest_timestamp) : 'N/A',
        'Time': s.latest_timestamp ? formatTime(s.latest_timestamp) : 'N/A'
      }));
    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `Batch_Summary_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportSummaryPDF = () => {
    if (selectedBatchesForExport.size === 0) {
      toast.error('Please select at least one batch to export');
      return;
    }

    const dataToExport = summaryData.filter(s => selectedBatchesForExport.has(s.batch_code));
    if (dataToExport.length === 0) {
      toast.error('No matching batches found to export');
      return;
    }

    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'pt',
        format: 'a3'
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const generatedAt = `${formatDate(new Date())} ${formatTime(new Date())}`;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(15, 23, 42);
      doc.text('Batch Summary Report', 24, 30);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text(`Selected Batches: ${dataToExport.length}   |   Generated: ${generatedAt}`, 24, 46);

      const tableData = dataToExport.map(s => [
        s.center_code || 'N/A',
        s.batch_code || 'N/A',
        s.program_name || 'N/A',
        s.batch_start_date || 'N/A',
        calculateDaysSince(s.batch_start_date),
        String(s.total_students ?? 0),
        String(s.validated ?? 0),
        String(s.revalidated ?? 0),
        String(s.pending ?? 0),
        String(s.absent ?? 0),
        String(s.rejected ?? 0),
        s.assigned_ae || 'N/A',
        s.validated_by || 'N/A',
        safeFormatDate(s.latest_timestamp),
        safeFormatTime(s.latest_timestamp)
      ]);

      autoTable(doc, {
        startY: 58,
        head: [[
          'Center Code',
          'Batch Code',
          'Program Name',
          'Batch Start Date',
          'Days Since Start',
          'Total Students',
          'Validated',
          'Revalidated',
          'Pending',
          'Absent',
          'Rejected',
          'Aligned AE',
          'Validated By',
          'Date',
          'Time'
        ]],
        body: tableData,
        theme: 'grid',
        tableWidth: 'auto',
        margin: { top: 58, left: 24, right: 24, bottom: 30 },
        styles: {
          fontSize: 7.5,
          cellPadding: 4,
          overflow: 'linebreak',
          valign: 'middle',
          textColor: [30, 41, 59],
          lineColor: [203, 213, 225],
          lineWidth: 0.5
        },
        headStyles: {
          fillColor: [13, 148, 136],
          textColor: [255, 255, 255],
          fontSize: 7.5,
          fontStyle: 'bold',
          halign: 'center',
          valign: 'middle'
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        },
        columnStyles: {
          3: { halign: 'center' },
          4: { halign: 'center' },
          5: { halign: 'center' },
          6: { halign: 'center' },
          7: { halign: 'center' },
          8: { halign: 'center' },
          9: { halign: 'center' },
          10: { halign: 'center' },
          13: { halign: 'center' },
          14: { halign: 'center' }
        }
      });

      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(`Page ${i} of ${pageCount}`, pageWidth - 24, pageHeight - 12, { align: 'right' });
      }

      doc.save(`Batch_Summary_${new Date().toISOString().split('T')[0]}.pdf`);
      toast.success('Batch Summary PDF downloaded successfully');
    } catch (err: any) {
      console.error('Error exporting summary PDF:', err);
      toast.error(err?.message || 'Failed to export summary PDF');
    }
  };

  const toggleSelectAll = () => {
    if (selectedBatchesForExport.size === filteredSummary.length) {
      setSelectedBatchesForExport(new Set());
    } else {
      setSelectedBatchesForExport(new Set(filteredSummary.map(s => s.batch_code)));
    }
  };

  const toggleSelectBatch = (batchCode: string) => {
    const newSelected = new Set(selectedBatchesForExport);
    if (newSelected.has(batchCode)) {
      newSelected.delete(batchCode);
    } else {
      newSelected.add(batchCode);
    }
    setSelectedBatchesForExport(newSelected);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div className="glass-card p-8 rounded-2xl shadow-sm border border-brand-border backdrop-blur-md">
        <h1 className="text-3xl font-black text-brand-text tracking-tight uppercase italic flex items-center gap-3">
          <FileText className="text-brand-primary" size={28} />
          Batch Reports
        </h1>
        <p className="text-slate-500 text-sm mt-1 font-medium italic opacity-70">
          Aggregated batch summaries and detailed exportable reports.
        </p>
      </div>

      <div className="space-y-6">
        <div className="flex flex-col xl:flex-row gap-4 items-start xl:items-center justify-between">
          <div className="relative w-full flex flex-wrap items-center gap-4 flex-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                type="text" 
                placeholder="Search by Center or Batch Code..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full glass-card border border-brand-border rounded-2xl py-4 pl-12 pr-4 text-sm font-medium outline-none focus:ring-2 focus:ring-brand-muted/50 shadow-sm transition-all"
              />
            </div>
            <select
              value={programFilter}
              onChange={(e) => setProgramFilter(e.target.value)}
              className="glass-card border border-brand-border rounded-2xl py-4 px-4 text-sm font-medium outline-none focus:ring-2 focus:ring-brand-muted/50 shadow-sm transition-all w-48 text-ellipsis"
            >
              <option value="All">All Programs</option>
              {uniquePrograms.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="glass-card border border-brand-border rounded-2xl py-4 px-4 text-sm font-medium outline-none focus:ring-2 focus:ring-brand-muted/50 shadow-sm transition-all w-48"
            >
              <option value="All">All Statuses</option>
              <option value="Validated">Validated</option>
              <option value="ReValidated">ReValidated</option>
              <option value="Pending">Pending</option>
              <option value="Absent">Absent</option>
              <option value="Rejected">Rejected</option>
            </select>
            <select
              value={validatedByFilter}
              onChange={(e) => setValidatedByFilter(e.target.value)}
              className="glass-card border border-brand-border rounded-2xl py-4 px-4 text-sm font-medium outline-none focus:ring-2 focus:ring-brand-muted/50 shadow-sm transition-all w-48 text-ellipsis"
            >
              <option value="All">All Validators</option>
              {uniqueValidatedBy.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 w-full md:w-auto items-center">
            {selectedBatchesForExport.size > 0 && (
              <>
                <span className="text-sm font-bold text-slate-500 mr-2 border-r border-slate-300 pr-4">
                  {selectedBatchesForExport.size} Selected
                </span>
                <button onClick={handleExportSummaryCSV} className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-amber-500/10 text-amber-600 border-amber-500/20 hover:bg-amber-100">
                  <TableIcon size={14} /> CSV
                </button>
                <button onClick={handleExportSummaryExcel} className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-emerald-500/10 text-emerald-600 border-emerald-500/20 hover:bg-emerald-100">
                  <TableIcon size={14} /> Excel
                </button>
                <button onClick={handleExportSummaryPDF} className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-rose-500/10 text-rose-600 border-rose-500/20 hover:bg-rose-100">
                  <Download size={14} /> PDF
                </button>
                <button 
                  onClick={handleExportSelectedBatchesDetailedExcel}
                  disabled={exportingDetails}
                  className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-teal-500/10 text-teal-700 border-teal-500/30 hover:bg-teal-100 font-bold disabled:opacity-50"
                  title="Export all individual student verification records for selected batches"
                >
                  {exportingDetails ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                  Student Audit Log ({selectedBatchesForExport.size})
                </button>
              </>
            )}
            <button 
              onClick={() => fetchData(true)} 
              className="p-3 glass-card text-brand-hover rounded-2xl border border-brand-border hover:bg-brand-muted transition-colors shadow-sm ml-2"
              title="Refresh Reports (Force sync with server)"
            >
              <RefreshCcw size={16} className={loading ? 'animate-spin text-teal-600' : ''} />
            </button>
          </div>
        </div>

        <div className="glass-card rounded-2xl shadow-lg border border-brand-border overflow-hidden">
          <div className="overflow-auto max-h-[60vh] relative">
            <table className="w-full text-left relative min-w-max">
              <thead className="bg-[#f8fafc] border-b border-brand-border sticky top-0 z-20 shadow-sm">
                <tr className="text-brand-text/70 text-[10px] font-black uppercase tracking-widest">
                  <th className="px-6 py-5 w-12 text-center bg-[#f8fafc] sticky top-0">
                    <input 
                      type="checkbox" 
                      className="accent-brand-primary w-4 h-4 cursor-pointer rounded"
                      checked={filteredSummary.length > 0 && selectedBatchesForExport.size === filteredSummary.length}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Center Code</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Batch Code</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Program Name</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Batch Start Date</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Days Since Start</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Total Students</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Visit #</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Validation</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Revalidation</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Pending</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Absent</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Rejected</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Aligned AE</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Validated By</th>
                  <th className="px-6 py-5 bg-[#f8fafc] sticky top-0">Date & Time</th>
                  <th className="px-6 py-5 sticky right-0 top-0 bg-[#f8fafc] shadow-[-4px_0_15px_-3px_rgba(0,0,0,0.05)] z-30">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-divide">
                {filteredSummary.length > 0 ? (
                  filteredSummary.map((s, idx) => (
                    <motion.tr 
                      key={`${s.center_code}_${s.batch_code}`} 
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: Math.min(idx * 0.05, 0.5) }}
                      className={cn(idx % 2 === 0 ? "bg-white/20" : "bg-white/10", "hover-lift group backdrop-blur-sm")}
                    >
                      <td className="px-6 py-4 text-center">
                        <input 
                          type="checkbox" 
                          className="accent-brand-primary w-4 h-4 cursor-pointer rounded"
                          checked={selectedBatchesForExport.has(s.batch_code)}
                          onChange={() => toggleSelectBatch(s.batch_code)}
                        />
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-bold text-sm text-brand-text mb-0.5">{s.center_code}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-bold text-slate-600 text-sm mb-0.5">{s.batch_code}</span>
                      </td>
                      <td className="px-6 py-4 max-w-[150px] truncate" title={s.program_name || 'N/A'}>
                        <span className="font-bold text-slate-600 text-xs mb-0.5">{s.program_name || 'N/A'}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-bold text-slate-600 text-sm mb-0.5">{s.batch_start_date || 'N/A'}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-bold text-brand-primary text-sm mb-0.5">{calculateDaysSince(s.batch_start_date)}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-brand-text">{s.total_students}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-bold text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-lg border border-blue-200">Visit #{s.visit_count || 1}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-emerald-600">{s.validated}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-blue-600">{s.revalidated}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-amber-600">{s.pending}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-slate-600">{s.absent}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-rose-600">{s.rejected}</span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                         <p className="text-[11px] font-bold text-slate-700">{s.assigned_ae}</p>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                         <p className="text-[11px] font-bold text-slate-700">{s.validated_by || 'N/A'}</p>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                         <p className="text-[11px] text-slate-500 font-mono font-bold">{formatDate(s.latest_timestamp)}</p>
                         <p className="text-[10px] text-slate-400 font-mono">{formatTime(s.latest_timestamp)}</p>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap sticky right-0 glass-card shadow-[-4px_0_15px_-3px_rgba(0,0,0,0.05)] z-10">
                         <button 
                           onClick={() => openBatchDetails(s.batch_code, s.center_code)}
                           className="btn-secondary py-1.5 px-3 text-xs flex items-center gap-1 hover:bg-slate-100"
                         >
                           <Eye size={14} /> View Details
                         </button>
                      </td>
                    </motion.tr>
                  ))
                ) : (
                  <motion.tr
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                  >
                    <td colSpan={17} className="px-8 py-20 text-center">
                      <div className="flex flex-col items-center gap-3">
                        <Search size={48} className="text-slate-200" />
                        <p className="text-slate-400 font-bold">No reports matched your criteria.</p>
                      </div>
                    </td>
                  </motion.tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {selectedBatch && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[100] bg-slate-950/45 backdrop-blur-md flex items-center justify-center p-4 md:p-8"
          >
            <motion.div 
              initial={{ scale: 0.94, y: 15, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.94, y: 15, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="bg-brand-bg w-full max-w-6xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] border border-white/50"
            >
              <div className="p-6 border-b border-brand-border glass-card flex justify-between items-center shrink-0">
                <div>
                  <h2 className="text-xl font-bold text-brand-text">Detailed Report: {selectedBatch}</h2>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    {detailsLoading ? 'Loading records...' : `Found ${selectedBatchData.length} records`}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button 
                    disabled={detailsLoading || selectedBatchData.length === 0}
                    onClick={() => handleExportCSV(selectedBatchData, `Batch_${selectedBatch}`)} 
                    className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-amber-500/10 text-amber-600 border-amber-500/20 hover:bg-amber-100 disabled:opacity-50"
                  >
                    <TableIcon size={14} /> CSV
                  </button>
                  <button 
                    disabled={detailsLoading || selectedBatchData.length === 0}
                    onClick={() => handleExportExcel(selectedBatchData, `Batch_${selectedBatch}`)} 
                    className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-emerald-500/10 text-emerald-600 border-emerald-500/20 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <TableIcon size={14} /> Excel
                  </button>
                  <button 
                    disabled={detailsLoading || selectedBatchData.length === 0}
                    onClick={() => handleExportPDF(selectedBatchData, `Batch_${selectedBatch}`)} 
                    className="btn-secondary py-2 px-3 text-xs flex items-center gap-1 bg-rose-500/10 text-rose-600 border-rose-500/20 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Download size={14} /> PDF
                  </button>
                  <div className="w-px h-6 bg-slate-200 mx-1"></div>
                  <button 
                    onClick={() => {
                      setSelectedBatch(null);
                      setSelectedBatchDetails([]);
                    }}
                    className="p-2 bg-slate-100 text-slate-500 hover:bg-rose-100 hover:text-rose-600 rounded-xl transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-auto p-6 bg-brand-bg/50">
                {detailsLoading ? (
                  <div className="flex flex-col items-center justify-center p-20 gap-3">
                    <Loader2 className="animate-spin text-teal-600" size={38} />
                    <p className="text-sm font-semibold text-slate-600">Loading student verification records for {selectedBatch}...</p>
                  </div>
                ) : (
                <div className="glass-card rounded-2xl shadow-lg border border-brand-border overflow-hidden">
                  <div className="overflow-auto max-h-[60vh] relative">
                    <table className="w-full text-left relative min-w-max">
                      <thead className="bg-[#f8fafc] border-b border-brand-border sticky top-0 z-20 shadow-sm">
                        <tr className="text-brand-text/70 text-[10px] font-black uppercase tracking-widest">
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Student Code</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Student Name</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Batch Code</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Center Code</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Program Name</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Education Qual.</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Batch Start Date</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Days Since Start</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Mic</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Camera</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validation Status</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validation Visit Against Student</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validation Attempts Against Batch</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validation Count</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validated In Attempt</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Revalidation Count</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Revalidated In Attempt</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Absent Count</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Absent In Attempt</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Rejection Count</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Rejected In Attempt</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">History Log</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validation Type</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Recording Link</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Remarks</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Aligned AE</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Validated By</th>
                          <th className="px-6 py-4 bg-[#f8fafc] sticky top-0">Date & Time</th>
                        </tr>
                      </thead>
                    <tbody className="divide-y divide-brand-divide">
                      {selectedBatchData.map((v, idx) => {
                        const breakdown = getStudentAttemptBreakdown(v);
                        return (
                        <motion.tr 
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.2, delay: Math.min(idx * 0.05, 0.5) }}
                          key={v.id} 
                          className={cn(idx % 2 === 0 ? "bg-white/60" : "bg-white/40", "hover-lift backdrop-blur-sm")}
                        >
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="text-xs bg-slate-100 text-slate-800 px-2 py-1 rounded font-mono font-bold border border-slate-200">{v.student_code}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <p className="font-bold text-sm text-brand-text mb-0.5">{v.student_name}</p>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-slate-600 text-xs block">{v.batch_code}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-[10px] uppercase tracking-widest text-brand-primary">{v.center_code}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap max-w-[150px] truncate" title={v.program_name || 'N/A'}>
                            <span className="font-bold text-slate-600 text-[10px] block">{v.program_name || 'N/A'}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap max-w-[150px] truncate" title={v.education_qualification || 'N/A'}>
                            <span className="font-bold text-slate-600 text-[10px] block">{v.education_qualification || 'N/A'}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-slate-600 text-[10px] block">{v.batch_start_date || 'N/A'}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-brand-primary text-[10px] block">{calculateDaysSince(v.batch_start_date)}</span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shadow-sm",
                              v.mic_on ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" : "bg-rose-500/10 text-rose-600 border-rose-500/20"
                            )}>
                              {v.mic_on ? 'Turned On' : 'Not Turn On'}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shadow-sm",
                              v.video_on ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" : "bg-rose-500/10 text-rose-600 border-rose-500/20"
                            )}>
                              {v.video_on ? 'Turned On' : 'Not Turn On'}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shadow-sm",
                              v.status === 'Validated' ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" :
                              v.status === 'ReValidated' ? "bg-blue-500/10 text-blue-600 border-blue-500/20" :
                              v.status === 'Absent' ? "bg-slate-50 text-slate-700 border-slate-300" :
                              v.status === 'Rejected' ? "bg-rose-500/10 text-rose-600 border-rose-500/20" :
                              "bg-amber-500/10 text-amber-600 border-amber-500/20" // Pending
                            )}>
                              {v.status || 'Pending'}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-xs bg-blue-50 text-blue-700 px-2.5 py-1 rounded-lg border border-blue-200">
                              Visit #{v.visit_count || 1}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className="font-bold text-xs bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 font-mono">
                              {breakdown.totalAttempts}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap text-center">
                            <span className={cn(
                              "font-bold text-xs px-2.5 py-1 rounded-lg border font-mono",
                              breakdown.validatedCount > 0 ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-400 border-slate-200"
                            )}>
                              {breakdown.validatedCount}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            {breakdown.validatedAttempts ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                {breakdown.validatedAttempts}
                              </span>
                            ) : <span className="text-slate-300 text-xs font-mono">-</span>}
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap text-center">
                            <span className={cn(
                              "font-bold text-xs px-2.5 py-1 rounded-lg border font-mono",
                              breakdown.revalidatedCount > 0 ? "bg-blue-50 text-blue-700 border-blue-200" : "bg-slate-50 text-slate-400 border-slate-200"
                            )}>
                              {breakdown.revalidatedCount}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            {breakdown.revalidatedAttempts ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                {breakdown.revalidatedAttempts}
                              </span>
                            ) : <span className="text-slate-300 text-xs font-mono">-</span>}
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap text-center">
                            <span className={cn(
                              "font-bold text-xs px-2.5 py-1 rounded-lg border font-mono",
                              breakdown.absentCount > 0 ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-slate-50 text-slate-400 border-slate-200"
                            )}>
                              {breakdown.absentCount}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            {breakdown.absentAttempts ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                {breakdown.absentAttempts}
                              </span>
                            ) : <span className="text-slate-300 text-xs font-mono">-</span>}
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap text-center">
                            <span className={cn(
                              "font-bold text-xs px-2.5 py-1 rounded-lg border font-mono",
                              breakdown.rejectedCount > 0 ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-slate-50 text-slate-400 border-slate-200"
                            )}>
                              {breakdown.rejectedCount}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            {breakdown.rejectedAttempts ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                {breakdown.rejectedAttempts}
                              </span>
                            ) : <span className="text-slate-300 text-xs font-mono">-</span>}
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <button
                              onClick={() => setHistoryModalStudent(v)}
                              className="btn-secondary py-1 px-2.5 text-[10px] flex items-center gap-1 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border-indigo-200 cursor-pointer"
                              title="View full attempt log & validation history"
                            >
                              <Clock size={12} /> History ({Array.isArray(v.validation_history) ? v.validation_history.length : 0})
                            </button>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border shadow-sm",
                              v.validation_type === 'Online' ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" :
                              v.validation_type === 'Offline' ? "bg-blue-500/10 text-blue-600 border-blue-500/20" :
                              "bg-slate-50 text-slate-700 border-slate-300" 
                            )}>
                              {v.validation_type || 'N.A.'}
                            </span>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <a href={v.recording_link && v.recording_link !== 'N.A.' && v.recording_link.startsWith('http') ? v.recording_link : undefined} target="_blank" rel="noopener noreferrer" className={cn("text-[11px] font-bold", v.recording_link && v.recording_link !== 'N.A.' ? "text-brand-primary underline" : "text-slate-700 pointer-events-none")}>{v.recording_link || 'N/A'}</a>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                             <p className="text-[11px] font-bold text-slate-700">{v.remarks || 'N/A'}</p>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                             <p className="text-[11px] font-bold text-slate-700">{v.ae_name || 'N/A'}</p>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                             <p className="text-[11px] font-bold text-slate-700">{v.validated_by || 'N/A'}</p>
                          </td>
                          <td className="px-6 py-3 whitespace-nowrap">
                            <p className="text-[11px] text-slate-500 font-mono font-bold">{v.created_at ? formatDate(v.created_at) : 'N/A'}</p>
                            {v.created_at && <p className="text-[10px] text-slate-400 font-mono">{formatTime(v.created_at)}</p>}
                          </td>
                        </motion.tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ValidationHistoryModal
        isOpen={!!historyModalStudent}
        onClose={() => setHistoryModalStudent(null)}
        student={historyModalStudent}
      />
    </div>
  );
}
