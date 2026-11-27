import { SimpleChange } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfirmationService, MessageService } from 'primeng/api';
import { PlanoMesasComponent } from './plano-mesas.component';
import { PlanoSalonService } from '../../../service/plano-salon.service';
import { SupabaseService } from '../../../../services/supabase.service';
import { Mesa } from '../../../../model/Mesa';

const STORAGE_KEY = 'willy_plano_salon_v1';

class MockSupabaseService {
    client = {
        from: () => ({
            select: async () => ({
                data: null,
                error: { status: 404, code: 'PGRST205', message: 'plano_salon not found' }
            }),
            upsert: async () => ({
                data: null,
                error: { status: 404, code: 'PGRST205', message: 'plano_salon not found' }
            })
        }),
        channel: () => ({
            on: () => ({
                subscribe: () => ({ unsubscribe: () => {} })
            })
        })
    };
}

function makeMesas(): Mesa[] {
    return [
        { idmesa: 1, numero: 1 as any, piso: 1 as any, estado: '1', pedidos: [] },
        { idmesa: 2, numero: 2 as any, piso: 1 as any, estado: '1', pedidos: [] },
        { idmesa: 14, numero: 14 as any, piso: 2 as any, estado: '1', pedidos: [] }
    ];
}

describe('PlanoMesasComponent persistence & resize', () => {
    beforeEach(async () => {
        localStorage.removeItem(STORAGE_KEY);
        await TestBed.configureTestingModule({
            imports: [PlanoMesasComponent],
            providers: [
                PlanoSalonService,
                MessageService,
                ConfirmationService,
                { provide: SupabaseService, useClass: MockSupabaseService }
            ]
        }).compileComponents();
    });

    afterEach(() => {
        localStorage.removeItem(STORAGE_KEY);
    });

    it('preserves resized and repositioned mesa dimensions across async reload with initially empty mesas[]', async () => {
        const mesas = makeMesas();

        // 1. Mount first instance and load mesas
        const fixture1: ComponentFixture<PlanoMesasComponent> = TestBed.createComponent(PlanoMesasComponent);
        const comp1 = fixture1.componentInstance;
        comp1.mesas = mesas;
        fixture1.detectChanges();
        await comp1.ngOnInit();
        comp1.ngOnChanges({ mesas: new SimpleChange([], mesas, true) });
        fixture1.detectChanges();

        // 2. Enter edit mode, drag-resize and move Mesa 1
        comp1.activarModoEdicion();
        fixture1.detectChanges();

        const origLayout = { ...comp1.currentPlano.mesas['1'] };
        const canvasEl = comp1.planoCanvasRef?.nativeElement as HTMLDivElement;
        spyOn(canvasEl, 'getBoundingClientRect').and.returnValue({
            left: 0,
            top: 0,
            width: 1000,
            height: 600,
            right: 1000,
            bottom: 600,
            x: 0,
            y: 0,
            toJSON: () => ({})
        });

        // Simulate selecting & dragging SE resize handle +100px width (+10%), +60px height (+10%)
        comp1.onItemPointerDown('mesa', 1, new PointerEvent('pointerdown', { button: 0, clientX: 50, clientY: 50 }));
        comp1.onWindowPointerUp();

        comp1.onResizePointerDown('mesa', 1, 'se', new PointerEvent('pointerdown', { button: 0, clientX: 150, clientY: 150 }));
        comp1.onWindowPointerMove(new PointerEvent('pointermove', { clientX: 250, clientY: 210 }));
        comp1.onWindowPointerUp();

        // Also move Mesa 1 +90px right (+9%), -120px up (-20%, since Mesa 1 starts near bottom row)
        comp1.onItemPointerDown('mesa', 1, new PointerEvent('pointerdown', { button: 0, clientX: 100, clientY: 200 }));
        comp1.onWindowPointerMove(new PointerEvent('pointermove', { clientX: 190, clientY: 80 }));
        comp1.onWindowPointerUp();

        const modified = comp1.currentPlano.mesas['1'];
        expect(modified.w).toBeGreaterThan(origLayout.w);
        expect(modified.h).toBeGreaterThan(origLayout.h);
        expect(modified.x).toBeGreaterThan(origLayout.x);
        expect(modified.y).toBeLessThan(origLayout.y);

        await comp1.guardarPlano();
        const savedSnapshot = { ...modified };
        fixture1.destroy();

        // 3. Re-mount fresh component with mesas initially [] (HomeComponent loading order)
        const fixture2: ComponentFixture<PlanoMesasComponent> = TestBed.createComponent(PlanoMesasComponent);
        const comp2 = fixture2.componentInstance;
        comp2.mesas = [];
        fixture2.detectChanges();
        await comp2.ngOnInit();

        // Simulate async arrival of mesas from HomeComponent.cargarMesas()
        comp2.mesas = mesas;
        comp2.ngOnChanges({ mesas: new SimpleChange([], mesas, false) });
        fixture2.detectChanges();

        const reloaded = comp2.getMesaLayout(mesas[0]);
        expect(reloaded.w).toBeCloseTo(savedSnapshot.w, 2);
        expect(reloaded.h).toBeCloseTo(savedSnapshot.h, 2);
        expect(reloaded.x).toBeCloseTo(savedSnapshot.x, 2);
        expect(reloaded.y).toBeCloseTo(savedSnapshot.y, 2);
    });

    it('preserves saved floor-2 mesa dimensions when cargarPlanos is called with empty array', async () => {
        const service = TestBed.inject(PlanoSalonService);
        const mesas = makeMesas();
        const initial = await service.cargarPlanos(mesas);
        initial['2'].mesas['14'] = {
            numero: '14',
            x: 45,
            y: 28,
            w: 27,
            h: 34,
            forma: 'rectangular',
            sillas: 6,
            rotacion: 0
        };
        await service.guardarPlanos(initial);

        // Simulate reload before mesas[] loaded
        const loadedEarly = await service.cargarPlanos([]);
        expect(loadedEarly['2'].mesas['14'].w).toBe(27);
        expect(loadedEarly['2'].mesas['14'].h).toBe(34);
        expect(loadedEarly['2'].mesas['14'].x).toBe(45);
        expect(loadedEarly['2'].mesas['14'].y).toBe(28);
    });

    it('reverts only to last saved custom layout (not factory defaults) when Cancelar is clicked', async () => {
        const mesas = makeMesas();
        const fixture = TestBed.createComponent(PlanoMesasComponent);
        const comp = fixture.componentInstance;
        comp.mesas = mesas;
        fixture.detectChanges();
        await comp.ngOnInit();
        comp.ngOnChanges({ mesas: new SimpleChange([], mesas, true) });

        // First save custom size/position for Mesa 2
        comp.activarModoEdicion();
        comp.currentPlano.mesas['2'].w = 24;
        comp.currentPlano.mesas['2'].h = 30;
        comp.currentPlano.mesas['2'].x = 31;
        comp.currentPlano.mesas['2'].y = 26;
        await comp.guardarPlano();

        // Enter edit mode again, make temporary change, and click Cancelar
        comp.activarModoEdicion();
        comp.currentPlano.mesas['2'].w = 40;
        comp.currentPlano.mesas['2'].x = 50;
        comp.cancelarModoEdicion();

        expect(comp.currentPlano.mesas['2'].w).toBe(24);
        expect(comp.currentPlano.mesas['2'].h).toBe(30);
        expect(comp.currentPlano.mesas['2'].x).toBe(31);
        expect(comp.currentPlano.mesas['2'].y).toBe(26);
    });
});
