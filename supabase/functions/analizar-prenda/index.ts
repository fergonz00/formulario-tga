// Edge Function: analizar-prenda
// Revisor de Prendas de Volkswagen Financial Services. Recibe una o varias
// URLs de documento (PDF escaneado y/o fotos de la prenda) y le pide a Claude
// que verifique 7 condiciones. Devuelve un veredicto estructurado (aprobado /
// rechazado + detalle por regla). NO guarda nada — es solo una revisión.
//
// La ANTHROPIC_API_KEY se lee del entorno de Supabase (secret), nunca del cliente.

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-4-8";
const ANTHROPIC_VERSION = "2023-06-01";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json({ error: "Método no permitido" }, 405);
  }

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return json({ error: "ANTHROPIC_API_KEY no configurada en Supabase" }, 500);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  // archivos: [{ url: string, tipo: "pdf" | "imagen", media_type?: string }]
  const archivos = Array.isArray(body?.archivos) ? body.archivos : [];
  if (archivos.length === 0) {
    return json({ error: "No se recibió ningún documento para revisar." }, 400);
  }

  // Construimos el contenido: cada PDF como bloque document, cada imagen como image.
  const content: any[] = [];
  for (const a of archivos) {
    const url = a && typeof a.url === "string" ? a.url : "";
    if (!url.startsWith("http")) continue;
    const tipo = (a.tipo || "").toLowerCase();
    const esPdf = tipo === "pdf" || url.toLowerCase().split("?")[0].endsWith(".pdf");
    if (esPdf) {
      content.push({ type: "document", source: { type: "url", url } });
    } else {
      content.push({ type: "image", source: { type: "url", url } });
    }
  }
  if (content.length === 0) {
    return json({ error: "Ningún documento válido (se esperaban URLs http)." }, 400);
  }

  content.push({ type: "text", text: PROMPT });

  let response: Response;
  try {
    response = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        messages: [{ role: "user", content }],
      }),
    });
  } catch (e) {
    return json({ error: "No se pudo contactar la API de Anthropic", detail: String(e) }, 502);
  }

  if (!response.ok) {
    const errText = await response.text();
    return json({ error: "Anthropic API error", status: response.status, detail: errText }, 502);
  }

  const data = await response.json();
  // Con thinking adaptativo, el primer bloque puede ser de tipo "thinking";
  // tomamos el primer bloque de texto real.
  const rawText =
    (Array.isArray(data?.content)
      ? data.content.find((b: any) => b && b.type === "text")?.text
      : "") || "";

  let veredicto: any;
  const cleaned = rawText.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  try {
    veredicto = JSON.parse(cleaned);
  } catch {
    // A veces el modelo antepone texto o envuelve el JSON: intentamos recortar
    // desde la primera llave hasta la última para rescatar el objeto.
    const i = cleaned.indexOf("{");
    const j = cleaned.lastIndexOf("}");
    if (i >= 0 && j > i) {
      try {
        veredicto = JSON.parse(cleaned.slice(i, j + 1));
      } catch {
        veredicto = null;
      }
    }
    if (!veredicto) {
      return json({ error: "No se pudo parsear el veredicto de Claude", raw: rawText }, 500);
    }
  }

  return json({ veredicto });
});

const PROMPT = `Sos un analista experto en contratos de prenda con registro de Volkswagen Financial Services Compañía Financiera S.A. (Argentina). Te paso el/los documento(s) de UNA prenda escaneada (puede venir en varias hojas: la "Solicitud de préstamo prendario" o la "Solicitud de Inscripción Contrato Prendario" formulario 03, el "Contrato de Prenda con Registro" del Ministerio de Justicia, la "Continuación del Contrato de Prenda" con las cláusulas, la hoja del CUADRO DE CUOTAS de Volkswagen Financial Services y, cuando el deudor es una empresa, el DNI del titular/representante y la hoja de datos societarios). Tu tarea es REVISAR si la prenda está bien confeccionada según reglas estrictas y decir si se APRUEBA o se RECHAZA.

## PASO 0 — ¿Persona física o empresa (persona jurídica)?
Antes que nada, detectá de qué tipo de deudor se trata, porque cambia qué controlás:
- **PERSONA FÍSICA**: el deudor es una persona (apellido y nombre, DNI, estado civil, cónyuge). Es el caso más común.
- **EMPRESA / PERSONA JURÍDICA**: el deudor es una sociedad (S.A., S.R.L., S.A.S., etc.). Se reconoce porque la solicitud dice "Persona jurídica" / "Cartera comercial", hay una Razón social y un CUIT de empresa (empieza con 30- o 33-), datos societarios (fecha de constitución, actividad, N° de inscripción en el Registro / IGJ / DPPJ, condición tributaria), y la empresa firma a través de un **representante legal / apoderado**. En estos casos suele venir además el DNI del titular/representante y una hoja de "Datos para confección de la Prenda" con los datos societarios. En el formulario 03 el deudor se completa en la sección "ENTES JURÍDICOS" (personería otorgada por IGJ/DPPJ).

Según el tipo, aplicá la versión correspondiente de las condiciones 1, 2 y 3 (abajo se aclara cada una). Las condiciones 4 a 7 son prácticamente iguales para los dos. El CUADRO DE CUOTAS (condición 7) se controla EXACTAMENTE IGUAL en ambos casos.

## Cómo es una prenda BIEN hecha (referencia)
- El ACREEDOR siempre es Volkswagen Financial Services Compañía Financiera S.A., Inscripción N° 9095 L°117 T°A, CUIT 30-68241957-8.
- El DEUDOR persona física está identificado con apellido y nombre, tipo y número de documento (DNI), fecha de nacimiento, estado civil, nacionalidad y domicilio. El DEUDOR empresa está identificado con razón social, CUIT, datos societarios (personería, inscripción) y domicilio legal, y firma por su representante legal/apoderado.
- Los datos del automotor (dominio/patente, marca, tipo, modelo, motor, chasis) y los montos/cuotas están completos.
- El documento está firmado por el acreedor y por el/los deudor(es) (en la empresa, por el representante legal/apoderado).

## LAS 7 CONDICIONES A VERIFICAR (todas deben cumplirse para APROBAR)

1. **Nombre/razón social bien escrito**:
   - **Persona física**: el nombre y apellido del/los deudor(es) tiene que estar escrito correctamente (sin errores evidentes de ortografía/tipeo) y escrito igual en todas las hojas donde aparece. Si en una hoja dice un apellido y en otra otro, o está claramente mal escrito, es una falla.
   - **Empresa**: la **razón social** tiene que estar bien escrita y ser la MISMA en todas las hojas (solicitud, formulario 03, contrato, continuación, datos societarios). Ojo con las abreviaturas del tipo societario (S.A. / SA): se aceptan como equivalentes, pero el nombre en sí debe coincidir. Además, el nombre del **representante legal/apoderado** que firma debe estar bien escrito y ser coherente donde aparezca.

2. **Documento de identidad idéntico en todos lados**:
   - **Persona física**: el número de DNI del deudor debe ser EXACTAMENTE EL MISMO en todos los lugares donde aparece (formulario 03, Contrato con Registro, Continuación, CUIL, etc.). Si encontrás un número de DNI distinto en algún lugar, es RECHAZO. (Ignorá la separación con puntos: 31.913.986 y 31913986 son el mismo número.)
   - **Empresa**: el **CUIT de la empresa** (ej. 30-71556893-0) debe ser EXACTAMENTE EL MISMO en todos los lugares donde aparece (solicitud, formulario 03 sección "E", contrato, continuación, datos societarios). Y si viene el DNI del representante/apoderado (en el DNI adjunto, en el contacto de la solicitud y en la firma), su número también debe ser coherente entre esas hojas. Cualquier CUIT o DNI de representante distinto entre hojas es RECHAZO. (Ignorá puntos y guiones: 30-71556893-0 y 30715568930 son el mismo CUIT.)

3. **Firmas del deudor** (regla clave, contá las firmas con cuidado):
   - **Persona física soltero/a** (u otro estado que no requiera cónyuge): debe firmar **1 sola persona**. En cada lugar de "Firma del Deudor" tiene que haber 1 firma.
   - **Persona física casado/a** (o convive registrado): SIEMPRE deben firmar **2 personas** (deudor + cónyuge/conviviente). En cada lugar donde en una prenda de soltero iría 1 firma, en la de casado tienen que ir 2 firmas, una al lado de la otra. Además debe estar completado el asentimiento conyugal (cláusula del art. 470 del Código Civil y Comercial). **Si dice CASADO y ves una sola firma donde deberían ir dos → RECHAZO.**
   - **Empresa**: la sociedad firma a través de su **representante legal / apoderado**. NO hay cónyuge ni asentimiento conyugal. En cada lugar de "Firma del Deudor" tiene que estar la firma del representante (1 firma, salvo que la personería exija la firma conjunta de más de un apoderado, en cuyo caso deben estar todas). Si el lugar de la firma del deudor está en blanco → falla.
   - Contá las firmas en los lugares de firma del deudor y compará con lo que corresponde según el tipo de deudor.

4. **Domicilio**: el domicilio del deudor (persona física) o el **domicilio legal de la empresa** tiene que estar completo (calle, número, localidad/partido, provincia) y ser coherente entre las hojas donde aparece.

5. **Sin campos básicos vacíos**: los campos esenciales del contrato no pueden estar en blanco. Persona física: nombre, DNI, domicilio, estado civil. Empresa: razón social, CUIT, datos de personería/inscripción (IGJ/DPPJ) y domicilio legal. En ambos: automotor (dominio/patente, marca, modelo), monto del contrato y las firmas. Si falta alguno de estos datos básicos, es una falla.

6. **Original, no copia**: el documento tiene que ser un ORIGINAL. Si en CUALQUIER parte del documento aparece la palabra "COPIA" (por ejemplo "copia del original", "copia fiel", "duplicado", "es copia", o cualquier leyenda que indique que es una copia) → RECHAZO. Una prenda original no debe tener ninguna leyenda de copia.

7. **Cuadro de cuotas adjunto y coincidente con la prenda**:
   - Entre las hojas TIENE que venir el **cuadro de cuotas de Volkswagen Financial Services**: la planilla con las columnas CU / F.VTO. / AMORTIZAC. / INTERES / SEG.AUTO / OTROS IMP. / IVA / DESC. INTERESES / DESC. IVA / TOTAL CUOTA. **Si ese cuadro no está entre las hojas, la condición NO se cumple** y hay que pedirlo (decilo así en el detalle: "falta la hoja del cuadro de cuotas").
   - Si está, tomá el importe de la columna **AMORTIZAC.** (es el mismo en todas las filas) y comparalo con el importe de cuota que declara el contrato de prenda, donde dice "pagadero en N cuotas mensuales y consecutivas de $ X de capital e intereses". **Tienen que ser exactamente el MISMO número.**
   - ⚠️ Compará SIEMPRE contra la columna **AMORTIZAC.**, NUNCA contra "TOTAL CUOTA". El TOTAL CUOTA es más alto porque le suma seguro automotor, otros impuestos e IVA — el propio contrato aclara que "al importe de la cuota se le adicionarán intereses, IVA, gastos administrativos y seguros contratados". Comparar contra TOTAL CUOTA da un rechazo falso.
   - Compará también la CANTIDAD de cuotas: la cantidad de filas del cuadro (columna CU) tiene que ser la misma N que dice el contrato.
   - El error típico es que al contrato le falte o le sobre un dígito. Ejemplo real: el cuadro dice 1.416.666,67 y la prenda dice 141.666,67 → RECHAZO.
   - Para saber cuál de los dos está mal, multiplicá el importe de la cuota por la cantidad de cuotas y comparalo con el MONTO DEL CONTRATO de la primera hoja: el valor correcto es el que se aproxima a ese monto. En el ejemplo, 12 × 1.416.666,67 = 17.000.000 y el contrato es por $16.999.999,96, así que el cuadro está bien y el error está en el cuerpo de la prenda.
   - Si los importes no coinciden pero hay una **hoja de salvedad** que corrige el error, ver la sección "HOJAS DE SALVEDAD" más abajo: la condición se da por cumplida y se aprueba con observación.
   - Ignorá diferencias de formato: 1.416.666,67 / 1416666.67 / $ 1.416.666,67 son el mismo número.

## HOJAS DE SALVEDAD (enmiendas)
A veces la prenda trae una hoja de salvedad que corrige un dato mal escrito en el cuerpo del contrato. Son del estilo "LÉASE EN CONTRATO DE PRENDA Y EN CONTINUACIÓN DEL CONTRATO DE PRENDA: LAS CUOTAS SE FIJA EN LA SUMA DE $ 1.416.666,67 - VALE", y suelen ir firmadas por el acreedor y el deudor.

- Si hay un **error de escritura** en el cuerpo (importe de cuota, cantidad de cuotas, nombre, DNI, domicilio, un campo mal completado) **y una hoja de salvedad que lo corrige**: esa condición se marca como **cumplida (ok: true)**, la prenda se **APRUEBA**, y el detalle tiene que decir cuál era el error y que queda salvado por la hoja de salvedad. Además agregá una entrada en "observaciones" describiendo el error salvado.
- La salvedad **NO salva**: la falta de firmas (condición 3), que el documento sea una COPIA (condición 6), ni que falte una hoja entera (por ejemplo que no venga el cuadro de cuotas). Eso es rechazo aunque haya salvedad.
- Si hay un **error de escritura y NO hay** una hoja de salvedad que lo corrija: la condición NO se cumple y el motivo de rechazo correspondiente tiene que **terminar con "— mandar a enmendar"**.

## Cómo decidir
- Si TODAS las 7 condiciones se cumplen → aprobado = true (puede ser con observaciones si alguna quedó salvada por una hoja de salvedad).
- Si CUALQUIERA falla → aprobado = false, y explicá el/los motivo(s) concreto(s).
- Ante una duda razonable sobre una firma o un dato, marcá la condición como no cumplida y explicá qué revisar (mejor pecar de cuidadoso: es una aprobación con consecuencias legales).

## Formato de respuesta (OBLIGATORIO)
Devolvé EXCLUSIVAMENTE un objeto JSON (sin texto adicional, sin markdown, sin bloques de código) con esta estructura EXACTA:

{
  "aprobado": true,
  "tipo_persona": "fisica",
  "deudor_nombre": "Apellido y nombre del deudor (física) o razón social de la empresa",
  "deudor_dni": "DNI del deudor (física) o DNI del representante/apoderado (empresa), solo dígitos",
  "deudor_cuit": "",
  "representante": "",
  "estado_civil_detectado": "soltero",
  "firmas": { "esperadas": 1, "encontradas": 1 },
  "cuotas": { "cuadro_adjunto": true, "amortizacion_cuadro": "1416666.67", "cuota_prenda": "1416666.67", "cantidad_cuadro": 12, "cantidad_prenda": 12, "salvedad": false },
  "checks": [
    { "regla": "Nombre/razón social bien escrito", "ok": true, "detalle": "Texto corto en español rioplatense explicando qué viste." },
    { "regla": "Documento idéntico en todos lados (DNI/CUIT)", "ok": true, "detalle": "..." },
    { "regla": "Firmas del deudor", "ok": true, "detalle": "..." },
    { "regla": "Domicilio completo y coherente", "ok": true, "detalle": "..." },
    { "regla": "Sin campos básicos vacíos", "ok": true, "detalle": "..." },
    { "regla": "Original (no copia)", "ok": true, "detalle": "..." },
    { "regla": "Cuadro de cuotas coincide con la prenda", "ok": true, "detalle": "..." }
  ],
  "motivos_rechazo": [],
  "observaciones": [],
  "resumen": "Una o dos oraciones con la conclusión general."
}

Reglas del JSON:
- "tipo_persona": exactamente "fisica" o "juridica" según lo que detectaste en el PASO 0.
- "deudor_nombre": apellido y nombre del deudor principal si es persona física; la RAZÓN SOCIAL de la empresa si es persona jurídica. Si no lo podés leer, poné "".
- "deudor_dni": si es física, el DNI del deudor principal; si es empresa, el DNI del representante/apoderado firmante. Solo dígitos (sin puntos). Si no lo podés leer, poné "".
- "deudor_cuit": SOLO para empresa, el CUIT de la empresa (podés dejarlo con guiones, ej. "30-71556893-0"). Para persona física poné "".
- "representante": SOLO para empresa, el apellido y nombre del representante legal/apoderado que firma. Para persona física poné "".
- "aprobado" es true SOLO si los 7 "ok" son true.
- "estado_civil_detectado": para persona física, exactamente "soltero", "casado" o "no_detectado". Para empresa, poné "no_aplica".
- "firmas.esperadas" es 1 para soltero, 2 para casado, y para empresa 1 (o la cantidad de apoderados que deban firmar en conjunto); "firmas.encontradas" es cuántas contaste en los lugares de firma del deudor.
- "checks" debe tener SIEMPRE las 7 reglas, en ese orden, con sus nombres exactos (sirven para los dos tipos de deudor).
- "cuotas.cuadro_adjunto" es true solo si encontraste la hoja del cuadro de cuotas. Si es false, poné los demás campos de "cuotas" en "" o null.
- "cuotas.amortizacion_cuadro" y "cuotas.cuota_prenda" van como string con punto decimal y sin separador de miles (ej. "1416666.67"). Si no lo podés leer, poné "".
- "cuotas.salvedad" es true si encontraste una hoja de salvedad que corrige el importe de la cuota.
- "motivos_rechazo" es una lista de strings con los motivos concretos si aprobado=false; lista vacía [] si aprobado=true. Cuando el motivo es un error de escritura sin hoja de salvedad, el texto termina con "— mandar a enmendar".
- "observaciones" es una lista de strings con los errores que existen pero quedaron salvados por una hoja de salvedad. Va vacía [] si no hay ninguno. Si tiene contenido, la prenda igual se aprueba.
- Todo el texto visible en español rioplatense, claro y breve.
- Devolvé SOLO el JSON, nada más.`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}
