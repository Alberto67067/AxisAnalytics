import type { Tabla } from "./esquema";

// Perfil para ventas, pagos, existencias y turnos. Solo estas columnas se guardan.
const perfil = new Map(Object.entries({
    operations: "ID OperType Acct GoodID ObjectID Qtty Sign PriceIn PriceOut VATIn VATOut Discount CurrencyID CurrencyRate Date ShiftID UserRealTime",
    payments: "ID Acct OperType ObjectID Qtty Mode Sign Date Type CurrencyID CurrencyRate ShiftID",
    goods: "ID Code Name Measure1 PriceIn PriceOut1 MinQtty GroupID Deleted",
    store: "ID ObjectID GoodID Qtty Price LotID",
    currencies: "ID Currency ExchangeRate MinorUnitDigits",
    operationtype: "ID EN",
    paymenttypes: "ID Name",
    goodsgroups: "ID Name",
    objects: "ID Name Deleted CurrencyID",
    shift: "ID ObjectID DateTimeOpen DateTimeClose TotalOpen TotalFinal TotalWithdrawal DiffClose Status",
    cashbook: "ID Date OperType Sign Profit ObjectID Type CurrencyRate ShiftID",
    usersgroups: "ID Code Name"
}));

export function seleccionar(tablas: Tabla[]): Tabla[] {
    const elegidas: Tabla[] = [];
    for (const [nombre, columnas] of perfil) {
        const origen = tablas.find(t => t.nombre === nombre);
        if (!origen) throw Error("Falta la tabla " + nombre);
        const seleccion = columnas.split(" ").map(k => {
            const c = origen.columnas.find(x => x.nombre === k);
            if (!c) throw Error("Falta " + nombre + "." + k);
            return c;
        });
        elegidas.push({nombre, columnas: seleccion});
    }
    return elegidas;
}
