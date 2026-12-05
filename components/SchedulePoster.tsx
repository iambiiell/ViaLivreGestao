
import React, { useMemo } from 'react';
import { Trip, BusRoute } from '../types';
import { Landmark, Printer } from 'lucide-react';
import { AutoFitText } from './AutoFitText';

interface SchedulePosterProps {
  route: BusRoute;
  trips: Trip[];
}

const SchedulePoster: React.FC<SchedulePosterProps> = ({ route, trips }) => {
  const groupedTrips = useMemo(() => {
    const days = {
      weekdays: { ida: [] as string[], volta: [] as string[] },
      saturday: { ida: [] as string[], volta: [] as string[] },
      sunday: { ida: [] as string[], volta: [] as string[] },
    };

    trips.forEach(trip => {
      const time = trip.departure_time;
      const direction = trip.direction || 'IDA';
      const date = new Date(trip.trip_date);
      const day = date.getDay(); // 0=Sunday, 6=Saturday

      if (day === 0) {
        if (direction === 'IDA') { if (!days.sunday.ida.includes(time)) days.sunday.ida.push(time); }
        else { if (!days.sunday.volta.includes(time)) days.sunday.volta.push(time); }
      } else if (day === 6) {
        if (direction === 'IDA') { if (!days.saturday.ida.includes(time)) days.saturday.ida.push(time); }
        else { if (!days.saturday.volta.includes(time)) days.saturday.volta.push(time); }
      } else {
        if (direction === 'IDA') { if (!days.weekdays.ida.includes(time)) days.weekdays.ida.push(time); }
        else { if (!days.weekdays.volta.includes(time)) days.weekdays.volta.push(time); }
      }
    });

    // Sort times
    const sortTimes = (a: string, b: string) => a.localeCompare(b);
    days.weekdays.ida.sort(sortTimes);
    days.weekdays.volta.sort(sortTimes);
    days.saturday.ida.sort(sortTimes);
    days.saturday.volta.sort(sortTimes);
    days.sunday.ida.sort(sortTimes);
    days.sunday.volta.sort(sortTimes);

    return days;
  }, [trips]);

  const maxColumnCount = useMemo(() => {
    return Math.max(
      groupedTrips.weekdays.ida.length,
      groupedTrips.weekdays.volta.length,
      groupedTrips.saturday.ida.length,
      groupedTrips.saturday.volta.length,
      groupedTrips.sunday.ida.length,
      groupedTrips.sunday.volta.length,
      0
    );
  }, [groupedTrips]);

  const timeSizePx = maxColumnCount > 24 ? 12 : maxColumnCount > 16 ? 14 : maxColumnCount > 10 ? 16 : 19;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="bg-white p-3 sm:p-8 w-full max-w-full sm:max-w-[210mm] mx-auto shadow-2xl print:shadow-none print:p-0 my-4 sm:my-8 rounded-2xl sm:rounded-none print:rounded-none overflow-hidden">
      <div className="flex flex-wrap justify-between sm:justify-end items-center mb-4 print:hidden gap-2">
        <button onClick={handlePrint} className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg font-bold text-xs uppercase tracking-widest">
          <Printer size={16} /> Imprimir Poster (A4)
        </button>
      </div>

      <div className="border-2 sm:border-4 border-slate-900 p-3 sm:p-8 min-h-[297mm] flex flex-col bg-white max-w-full overflow-hidden">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-3 sm:gap-6 pb-4 sm:pb-6 border-b-4 border-slate-900">
          <div className="w-16 h-16 sm:w-24 sm:h-24 bg-slate-100 rounded-full flex items-center justify-center border-4 border-slate-900 shrink-0">
             <Landmark size={36} className="text-slate-900 sm:w-12 sm:h-12" />
          </div>
          <div className="min-w-0 flex-1 w-full">
            <AutoFitText
              as="h1"
              minFontSize={18}
              maxFontSize={32}
              maxLines={1}
              lineHeight={1.05}
              className="w-full font-black text-slate-900 tracking-tighter"
            >
              HORÁRIOS DE ÔNIBUS
            </AutoFitText>
            <p className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-[0.2em] sm:tracking-[0.3em] mt-2">Transporte Coletivo Municipal</p>
          </div>
        </div>

        {/* Route Info */}
        <div className="bg-slate-100 py-3 px-4 sm:py-4 sm:px-8 my-4 sm:my-6 flex justify-center items-center text-center max-w-full">
          <AutoFitText
            as="h2"
            minFontSize={8}
            maxFontSize={22}
            maxLines={1}
            lineHeight={1.2}
            fitKey={`${route.prefixo_linha}-${route.origin}-${route.destination}`}
            className="w-full font-black text-slate-900 uppercase italic whitespace-nowrap"
          >
            {route.prefixo_linha} - {route.origin} / {route.destination}
          </AutoFitText>
        </div>

        {/* Schedule Grid */}
        <div className="w-full max-w-full overflow-x-auto print:overflow-visible flex-1 flex flex-col">
          <div className="min-w-[620px] print:min-w-0 grid grid-cols-3 gap-0 border-4 border-slate-900 flex-1">
            {/* Column headers */}
            <div className="border-r-4 border-slate-900 bg-slate-900 text-white p-3 sm:p-4 text-center">
              <h3 className="text-sm sm:text-base font-black uppercase tracking-widest">DIAS ÚTEIS</h3>
            </div>
            <div className="border-r-4 border-slate-900 bg-slate-900 text-white p-3 sm:p-4 text-center">
              <h3 className="text-sm sm:text-base font-black uppercase tracking-widest">SÁBADOS</h3>
            </div>
            <div className="bg-slate-900 text-white p-3 sm:p-4 text-center">
              <h3 className="text-sm sm:text-base font-black uppercase tracking-widest">DOMINGOS / FERIADOS</h3>
            </div>

            {/* Sub-headers: IDA / VOLTA */}
            <div className="contents">
                {[groupedTrips.weekdays, groupedTrips.saturday, groupedTrips.sunday].map((dayData, idx) => (
                  <div key={idx} className={`grid grid-cols-2 ${idx < 2 ? 'border-r-4' : ''} border-slate-900 h-full`}>
                     <div
                       className="border-r-2 border-slate-400 bg-slate-50 text-center py-2 px-1 flex items-center justify-center min-h-[32px] min-w-0"
                       title={`Saída: ${route.origin}`}
                     >
                       <AutoFitText
                         as="span"
                         minFontSize={7.5}
                         maxFontSize={10.5}
                         maxLines={2}
                         lineHeight={1.15}
                         fitKey={`sp-ida-${route.origin}`}
                         className="w-full font-black uppercase tracking-tight text-slate-800 block text-center"
                       >
                         Saída: {route.origin}
                       </AutoFitText>
                     </div>
                     <div
                       className="bg-slate-50 text-center py-2 px-1 flex items-center justify-center min-h-[32px] min-w-0"
                       title={`Saída: ${route.destination}`}
                     >
                       <AutoFitText
                         as="span"
                         minFontSize={7.5}
                         maxFontSize={10.5}
                         maxLines={2}
                         lineHeight={1.15}
                         fitKey={`sp-volta-${route.destination}`}
                         className="w-full font-black uppercase tracking-tight text-slate-800 block text-center"
                       >
                         Saída: {route.destination}
                       </AutoFitText>
                     </div>
                     
                     <div className="p-2.5 sm:p-3.5 border-r-2 border-slate-400 space-y-1.5">
                        {dayData.ida.map(time => (
                          <div
                            key={time}
                            className="font-black text-slate-800 text-center font-mono leading-none border-b border-slate-100 pb-1"
                            style={{ fontSize: `${timeSizePx}px` }}
                          >
                            {time}
                          </div>
                        ))}
                     </div>
                     <div className="p-2.5 sm:p-3.5 space-y-1.5">
                        {dayData.volta.map(time => (
                          <div
                            key={time}
                            className="font-black text-slate-800 text-center font-mono leading-none border-b border-slate-100 pb-1"
                            style={{ fontSize: `${timeSizePx}px` }}
                          >
                            {time}
                          </div>
                        ))}
                     </div>
                  </div>
                ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 sm:mt-8 pt-4 sm:pt-6 border-t-4 border-slate-900 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-3">
           <div className="text-[10px] font-black text-slate-400 uppercase leading-tight">
             <p>Sujeito a alterações sem aviso prévio.</p>
             <p>Consulte o site oficial para atualizações em tempo real.</p>
           </div>
           <div className="sm:text-right">
              <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Gerado por</p>
              <p className="text-sm font-black text-slate-900 uppercase italic">CONSIMP Gestão de Frotas</p>
           </div>
        </div>
      </div>
    </div>
  );
};

export default SchedulePoster;
