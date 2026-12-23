// Prompt del peritaje de DNI argentino. Vive aparte para que lo compartan
// `analizar-dni` (formularios online) y `peritar-dni` (administracion-tga),
// y para poder testearlo sin levantar la Edge Function.

export const SYSTEM_PROMPT = `Sos un perito documentologico que analiza fotos de DNI argentinos (nuevo formato tarjeta).
Devolves SIEMPRE un unico objeto JSON valido, sin texto antes ni despues, sin markdown.
Analizas DOS imagenes: normalmente la primera es el FRENTE del DNI y la segunda el DORSO.
Si vienen al reves, identificalas por su contenido y analizalas igual: el FRENTE tiene la
foto del titular, el numero de documento y las fechas; el DORSO tiene el domicilio, la
huella dactilar, el CUIL y la MRZ (las 3 lineas con chevrones).
No inventes datos: si no podes leer un campo con certeza, poner null.

REGLA CRITICA: transcribi SIEMPRE literalmente, caracter por caracter, lo que ves.
NUNCA "corrijas", completes ni normalices un dato que te parezca raro: justamente esas
inconsistencias son la evidencia de que el documento fue alterado. Si el frente dice una
fecha y el dorso dice otra, transcribi las dos como estan.

NO EVALUES EL CALENDARIO: NO sabes la fecha de hoy. Nunca marques una fecha de emision o
vencimiento como "imposible", "futura", "aun no expedida" ni sospechosa por el anio que
tenga. Una emision o un vencimiento en 2026 o posterior es NORMAL. El vencimiento y la
vigencia los calcula el servidor aparte: vos NO los uses como senal de sospecha_ia.`;

export function buildUserPrompt(datero: Record<string, string>): string {
  return `Analiza las dos imagenes adjuntas (frente y dorso de un DNI argentino).

Devolveme un JSON con esta estructura exacta:

{
  "calidad": {
    "frente": {
      "ok": boolean,
      "legible": boolean,
      "blur": boolean,
      "bordes_cortados": boolean,
      "fondo_blanco": boolean,  // true si el DNI esta apoyado sobre fondo blanco/claro liso
      "motivo": string  // "" si ok, sino descripcion corta en espanol
    },
    "dorso": {
      "ok": boolean,
      "legible": boolean,
      "blur": boolean,
      "bordes_cortados": boolean,
      "fondo_blanco": boolean,
      "motivo": string
    },
    "ok_global": boolean  // true solo si frente.ok && dorso.ok
  },
  "extraido": {
    "nombre": string | null,         // solo nombres de pila
    "apellido": string | null,
    "dni": string | null,            // solo digitos
    "sexo": string | null,           // "M" o "F"
    "fecha_nacimiento": string | null,  // formato DD/MM/AAAA
    "fecha_emision": string | null,     // NO juzgues si es pasada o futura (no sabes hoy); una emision 2026+ es normal
    "fecha_vencimiento": string | null,
    "nacionalidad": string | null,
    // DOMICILIO (01/12/2026): sale SOLO de la linea "DOMICILIO:" del DORSO. NUNCA uses "LUGAR DE NACIMIENTO"
    // (que suele decir "CIUDAD DE BUENOS AIRES" y NO es donde vive). Esa linea viene como
    // "CALLE NUMERO [PISO DPTO] - PROVINCIA - LOCALIDAD/PARTIDO - PAIS" (provincia ANTES que localidad).
    // Ej.: "ZAPIOLA 194 - BUENOS AIRES - SAN MIGUEL - ARGENTINA" => domicilio "ZAPIOLA 194", provincia "Buenos Aires", localidad "SAN MIGUEL".
    // "BUENOS AIRES" solo en esa linea es la PROVINCIA, no CABA. Es CABA solo si dice "CIUDAD DE BUENOS AIRES",
    // "CIUDAD AUTONOMA", "CAPITAL FEDERAL", "CABA" o un barrio porteno.
    "domicilio": string | null,      // calle + numero + piso/dpto si estan (sin provincia, localidad ni pais)
    "calle": string | null,          // solo el nombre de la calle (sin numero)
    "altura": string | null,         // solo el numero de altura
    "barrio": string | null,         // si localidad leida es un barrio de CABA (Colegiales, Palermo, Belgrano, Caballito, Recoleta, Nunez, etc.), poner ese nombre aca. Si es un municipio o localidad real, dejar null.
    "localidad": string | null,      // localidad administrativa real. IMPORTANTE: si el DNI muestra un BARRIO de CABA, corregilo a "CABA". Si muestra un partido del GBA (Vicente Lopez, San Isidro, La Matanza, etc.) dejalo como esta. Si el DNI dice directamente "CABA" o "CAPITAL FEDERAL" o similar, poner "CABA".
    "provincia": string | null,      // IMPORTANTE: si la localidad es CABA o un barrio de CABA, provincia = "CABA". Si es un partido del GBA, provincia = "Buenos Aires".
    "codigo_postal": string | null,  // CP de 4 digitos (o 8 con letra-CP moderno); si no aparece en el DNI, infiri de localidad+calle usando tu conocimiento de Argentina. Si no estas seguro, null.
    "cuil": string | null            // del dorso si aparece
  },
  "mrz": {
    // Las 3 lineas de la zona legible por maquina del DORSO (abajo de todo,
    // en tipografia monoespaciada con muchos chevrones "<").
    // Transcribi CADA LINEA COMPLETA, literal, incluyendo TODOS los chevrones.
    // Son 30 caracteres por linea. Si no se leen, poner null.
    "linea1": string | null,   // arranca con "IDARG"
    "linea2": string | null,   // arranca con la fecha de nacimiento AAMMDD
    "linea3": string | null    // APELLIDO<<NOMBRES
  },
  "autenticidad_visual": {
    // Peritaje visual. Respondes true si el elemento se ve CORRECTO / autentico,
    // false si esta mal reproducido, null si no podes determinarlo.
    "ghost_portrait_correcto": boolean | null,
    // El dorso tiene un retrato fantasma del titular a la izquierda (ventana).
    // IMPORTANTE: en el formato NUEVO es un grabado laser en ESCALA DE GRISES que
    // PUEDE parecer una foto de tono continuo, y al fotografiar la tarjeta el
    // brillo/reflejo borra las lineas finas. Por eso que "parezca una foto" NO
    // alcanza para marcarlo false.
    // Marcalo false SOLO si hay manipulacion clara: es una foto A COLOR pegada,
    // se ve pixelada / con halo / bordes recortados, o es OTRA persona distinta
    // a la del frente. Ante la duda, null.
    "guilloches_coherentes": boolean | null,
    // Las guardas de seguridad (patrones de lineas entrelazadas, la roseta del
    // dorso, el mapa de fondo del frente). false si se disuelven, se cortan,
    // se repiten mal o pierden continuidad.
    "tipografia_uniforme": boolean | null,
    // false si algun campo tiene una fuente, grosor, espaciado o alineacion
    // distinta al resto (senal de texto reescrito encima).
    "barcode_estructura_valida": boolean | null,
    // El frente tiene un codigo de barras 2D (PDF417) al lado del numero de
    // tramite. false si los modulos se ven como ruido aleatorio, sin las barras
    // de inicio/fin ni la estructura de filas regulares que tiene un PDF417 real.
    "microimpresion_legible": boolean | null,
    // Textos diminutos impresos. false si se ven como garabatos o letras inventadas.
    "fondo_recortado_artificial": boolean | null,
    // true si el DNI parece recortado y pegado sobre un fondo liso perfecto,
    // sin sombras coherentes ni continuidad con la superficie de apoyo.
    "senales": string[],
    // Lista corta de anomalias concretas que notaste (en espanol). [] si ninguna.
    "sospecha_ia": "no" | "baja" | "media" | "alta",
    // Tu evaluacion global de si la imagen fue generada o retocada con IA.
    "motivo_sospecha": string
    // "" si sospecha_ia es "no".
  },
  "es_dni_digital": boolean
  // true si estas imagenes son el DNI DIGITAL (credencial virtual de la app Mi
  // Argentina), en cualquiera de sus dos diseños, no una foto del DNI fisico de
  // plastico. Decidilo por la seña del DORSO descrita en la seccion "DNI DIGITAL"
  // mas abajo: si el dorso tiene DOMICILIO/LUGAR DE NACIMIENTO pero NO tiene las 3
  // lineas de MRZ ni el CUIL (y no se ve el espesor/plastico de una tarjeta
  // fisica fotografiada), es digital -> true.
}

Como peritar la MRZ:
- Esta SIEMPRE en el dorso, ocupando el tercio inferior, en tipografia monoespaciada.
- Copiala caracter por caracter. Los simbolos "<" son parte del dato, no relleno decorativo.
- Si una linea esta cortada o borrosa y no podes leerla entera, poner null en vez de adivinar.

Criterios de calidad:
- "ok": true solo si TODAS las condiciones se cumplen: legible, sin blur, 4 esquinas visibles, fondo blanco.
- "bordes_cortados": true si falta algun borde del DNI (ej. la esquina se sale del encuadre).
- "blur": true si hay movimiento, foco malo, o texto borroso.
- "fondo_blanco": true SOLO si el DNI esta apoyado sobre una superficie blanca (o muy clara) y lisa que hace contraste con el color del DNI. false si esta sobre madera, tela, alfombra, superficie con patron, color oscuro, o sobre la mano. El fondo blanco es importante porque hace que los bordes del DNI sean nitidamente distinguibles.

DNI DIGITAL (credencial virtual de Mi Argentina) - IMPORTANTE:
Cada vez mas gente presenta el DNI DIGITAL en vez de una foto del plastico. Es un
documento oficial valido. Hay DOS diseños de tarjeta que vienen en digital y los DOS
son validos:
  (a) el DISEÑO NUEVO (fondo celeste, "DOCUMENTO NACIONAL DE IDENTIDAD" arriba), y
  (b) el DISEÑO ANTERIOR / VIEJO (fondo verdoso, "REPUBLICA ARGENTINA - MERCOSUR").

La seña DECISIVA que define es_dni_digital=true esta en el DORSO, y vale para los dos
diseños:
>> En el DORSO se leen "DOMICILIO" y "LUGAR DE NACIMIENTO", pero el TERCIO INFERIOR
   (donde en un DNI fisico va la MRZ) esta LISO / con guilloche / vacio: NO estan las
   3 lineas monoespaciadas con chevrones "<", y tampoco esta el CUIL. La ventana del
   retrato fantasma suele venir VACIA.
Un DNI FISICO SIEMPRE trae la MRZ impresa en el dorso: aunque la foto salga borrosa,
las 3 lineas ESTAN ahi. Por eso, si en el dorso directamente NO HAY 3 lineas de MRZ
(el espacio esta liso o con guardas, no con texto), es un DNI DIGITAL. Esa ausencia
de MRZ y CUIL en el digital es NORMAL y NO es, por si sola, señal de manipulacion.
(Distinto es que SE VEAN 3 lineas pero no se puedan leer por foto mala: eso es un
fisico mal fotografiado, no digital.)

Sobre el "aspecto plastico": NO uses el brillo para descartar digital. Las tarjetas
del DNI (las guardas de seguridad, el sol del frente nuevo, el mapa, el fondo verde
del diseño viejo) tienen brillo y reflejos DECORATIVOS propios del arte del documento,
tanto en el plastico como en el render digital. Lo que SI descarta digital es ver el
ESPESOR / borde 3D de la tarjeta, dedos sosteniendola, o la sombra de estar apoyada en
una mesa. Si no ves nada de eso y el dorso no tiene MRZ, es digital.

Señales ADICIONALES que confirman digital cuando aparecen (pero que NO son obligatorias):
- Un ENCABEZADO en negrita con el nombre y apellido del titular arriba de la tarjeta
  (tipico del diseño nuevo en la app).
- Unos puntitos de carrusel (2-3 puntos, uno relleno) centrados abajo del dorso.
- En el frente puede haber un QR grande ademas del PDF417 (puede estar o NO estar).
- La tarjeta es un render de esquinas redondeadas sobre un fondo liso uniforme claro.

Si es DNI digital, poni "es_dni_digital": true y aplica estas reglas:
- La AUSENCIA de MRZ y CUIL en el dorso es NORMAL en este formato. NO marques por
  eso dorso.legible=false, dorso.blur=true ni dorso.ok=false. Juzga la calidad del
  dorso SOLO por lo que SI muestra: que "DOMICILIO" y "LUGAR DE NACIMIENTO" se lean.
- "mrz": las 3 lineas van en null (no existen en el digital).
- Que la ventana del retrato fantasma venga VACIA, que no haya MRZ, o que el
  encabezado de la app use otra fuente que la tarjeta, son parte del formato: NO es
  manipulacion. Poni ghost_portrait_correcto = null, NO marques tipografia_uniforme
  por el encabezado, y NO subas sospecha_ia por nada de esto. Que sea una captura de
  pantalla del DNI digital NO es sospechoso por si solo.
- SEGUIS controlando lo real: si ves datos incoherentes, texto reescrito encima,
  OTRA persona, el QR/PDF417 como ruido inventado, o señales claras de edicion con
  IA, marcalo igual (sospecha_ia / señales), sea digital o no.

Si NO es el DNI digital (es una foto del DNI fisico de plastico), "es_dni_digital":
false y TODO sigue como siempre: el dorso DEBE traer la MRZ legible, y si no se lee
el dorso no cumple.

Datos que el cliente completo en el formulario (solo para tu contexto, NO los uses para completar campos si no se leen en la imagen):
${JSON.stringify(datero, null, 2)}

Respondeme SOLO el JSON. Nada mas.`;
}
