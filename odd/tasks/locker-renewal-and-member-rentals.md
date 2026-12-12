# Feature: Locker Renewal Checkout and Member Profile Rentals Management
Status: Completed
Owner: Orchestrator

## Specs
- S1: "al dar click a renovar casillero, me gustaria que se pusiera de nuevo el componente de compra actual, donde muestre la renovacion del casillero al socio, se realice el cobro y posterior mente ya se renueve"
- S2: "ademas me gustaria que cuando entras al perfil del socio, en la parte de guantes y casilleros, ahi mismo te deje dar click y te abra lo de los casilleros o guantes, teniendo ya seleccionados los que tiene asignados si tiene uno, para que desde ahi se pueda hacer una renta de casilleros o guantes, renovarlos, o devolver los guantes, ya que actualmente tienes que regresar a la pestaña principal, buscar el que tiene asociado el socio y ya renovarlo y es tedioso"

## Tasks
- [x] T1 (S1): Add renewal checkout mode with CurrentPurchaseCard in CasillerosModal | Route: direct inline | Commit: 8779468
- [x] T2 (S1): Add initial selection and action props to CasillerosModal and GuantesModal | Route: direct inline | Commit: 8779468
- [x] T3 (S2): Update backend member_summary to expose rental_id and asset_id | Route: direct inline | Commit: 8779468
- [x] T4 (S2): Add interactive actions to MemberDetail for lockers and gloves | Route: direct inline | Commit: 8779468
- [x] T5 (S2): Wire CasillerosModal and GuantesModal in LiveMemberDetail (Members.tsx) with open registers and refresh callbacks | Route: direct inline | Commit: 8779468
- [x] T6 (S1, S2): Update tests, verify test suite passes and manual validation | Route: direct inline | Commit: 8779468

## Log
- L1: "ayudame a una cosa, es que quiero corregir el proceso de renovar casillero, actualmente esta bien, entrar a la pestaña de casilleros y ves los que ya estan rentados, pero lo que pasa es que se renuevan con solo dar el click, si das click de nuevo se renueva otro mes y asi, sin registrar cobro, ni metodo de pago ni siquiera confirmar, creo que me gustaria una cosa, al dar click a renovar casillero, me gustaria que se pusiera de nuevo el componente de compra actual, donde muestre la renovacion del casillero al socio, se realice el cobro y posterior mente ya se renueve, ademas me gustaria que cuando entras al perfil del socio, en la parte de guantes y casilleros, ahi mismo te deje dar click y te abra lo de los casilleros o guantes, teniendo ya seleccionados los que tiene asignados si tiene uno, para que desde ahi se pueda hacer una renta de casilleros o guantes, renovarlos, o devolver los guantes, ya que actualmente tienes que regresar a la pestaña principal, buscar el que tiene asociado el socio y ya renovarlo y es tedioso"
