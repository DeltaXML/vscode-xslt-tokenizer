package com.deltaxml.xslt.debug;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.Map;

/**
 * Parses an input with an Invisible XML grammar, for the extension's grammar builder - with CoffeeFilter, the parser
 * Saxon's invisible-xml() uses, from the lib folder of the user's Saxon download. It's called by reflection, so the
 * adapter builds without it, and a Saxon jar without it gets a message, not a NoClassDefFoundError. Calling it directly,
 * not through invisible-xml(), works with Saxon-HE too, and gives what a failed or ambiguous parse says.
 *
 * A request: {"grammar": ixml text, "input": text}. The result: {"constructed": false, "error": ...} for a grammar
 * CoffeeFilter can't use; otherwise {"constructed": true, "succeeded", "tree": the XML - for a failed parse, the
 * failure as CoffeeFilter describes it - "line", "column", "offset" (of a failure), "ambiguous", "parses",
 * "grammarMs", "parseMs"}. Or {"error": {"message"}} for anything else.
 *
 * With --server, a request on each line of stdin and its result on a line of stdout, in a JVM kept running: the last
 * grammar compiled is kept, so a change to the input needn't compile it again
 */
public final class IxmlParse {
    private static String lastGrammar;
    private static Object lastParser;

    private IxmlParse() { }

    public static void main(String[] args) throws Exception {
        java.io.Writer out = new java.io.OutputStreamWriter(System.out, StandardCharsets.UTF_8);
        java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(System.in, StandardCharsets.UTF_8));
        if (args.length > 0 && "--server".equals(args[0])) {
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                if (!line.trim().isEmpty()) {
                    out.write(Json.stringify(respond(line)) + "\n");
                    out.flush();
                }
            }
            return;
        }
        StringBuilder request = new StringBuilder();
        for (String line = in.readLine(); line != null; line = in.readLine()) {
            request.append(line).append('\n');
        }
        out.write(Json.stringify(respond(request.toString())));
        out.flush();
    }

    private static Object respond(String json) {
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> request = (Map<String, Object>) Json.parse(json);
            return parse(Json.string(request, "grammar"), Json.string(request, "input"));
        } catch (ClassNotFoundException | NoClassDefFoundError e) {
            return Json.obj().with("error", Json.obj().with("message", "CoffeeFilter isn't on the classpath: it's in the lib folder of a SaxonJ download, beside the Saxon jar")
                .with("noCoffeeFilter", Boolean.TRUE));
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause() != null ? e.getCause() : e;
            return Json.obj().with("error", Json.obj().with("message", Debugger.message(cause)));
        } catch (Exception | LinkageError | StackOverflowError e) {
            return Json.obj().with("error", Json.obj().with("message", Debugger.message(e)));
        }
    }

    private static Object parse(String grammar, String input) throws Exception {
        Json.Obj result = Json.obj();
        long start = System.nanoTime();
        Object parser = lastParser;
        if (parser == null || !grammar.equals(lastGrammar)) {
            Class<?> invisibleXml = Class.forName("org.nineml.coffeefilter.InvisibleXml");
            // with the chart kept: where a failed parse got to (see chartFailure)
            Object options = Class.forName("org.nineml.coffeefilter.ParserOptions").getConstructor().newInstance();
            options.getClass().getMethod("setReturnChart", boolean.class).invoke(options, Boolean.TRUE);
            Object ixml = invisibleXml.getConstructor(options.getClass()).newInstance(options);
            parser = call(ixml, "getParserFromIxml", new Class<?>[] { String.class }, grammar);
            result.with("grammarMs", (System.nanoTime() - start) / 1000000L);
            // only when it's compiled: after a parse fails, constructed() is false, but the parser can still be used
            if (!(Boolean) call(parser, "constructed")) {
                Object exception = call(parser, "getException");
                String message = exception instanceof Throwable ? Debugger.message((Throwable) exception) : "CoffeeFilter can't use the grammar";
                lastParser = null;
                return result.with("constructed", Boolean.FALSE).with("error", Json.obj().with("message", message));
            }
            lastGrammar = grammar;
            lastParser = parser;
        }
        start = System.nanoTime();
        Object document = call(parser, "parse", new Class<?>[] { String.class }, input);
        boolean succeeded = (Boolean) call(document, "succeeded");
        // the tree can be got once
        String tree = (String) call(document, "getTree");
        result.with("constructed", Boolean.TRUE).with("succeeded", succeeded).with("parseMs", (System.nanoTime() - start) / 1000000L).with("tree", tree);
        if (succeeded) {
            boolean ambiguous = (Boolean) call(document, "isAmbiguous");
            result.with("ambiguous", ambiguous).with("parses", call(document, "getNumberOfParses"));
            Object parseResult = call(document, "getResult");
            nodes(parseResult, result);
            if (ambiguous) {
                ambiguities(parseResult, result);
            }
        } else {
            result.with("line", call(document, "getLineNumber")).with("column", call(document, "getColumnNumber")).with("offset", call(document, "getOffset"));
            chartFailure(document, input, tree, result);
        }
        return result;
    }

    private static final String NAME_ATTRIBUTE = "https://coffeefilter.nineml.org/attr/name";
    private static final String MARK_ATTRIBUTE = "https://coffeefilter.nineml.org/attr/mark";

    /**
     * The result's elements and attributes, in document order, each with the input it matched and its rule - from the
     * parse tree, walked with CoffeeFilter's TreeBuilder callbacks, which have each nonterminal's mark and extents: a
     * nonterminal marked ^ is an element, @ an attribute of the element it's in - with what's in it as its text - and -
     * neither, as are CoffeeFilter's own ($...). "nodes": [{"kind", "name", "rule", "start", "end"}], in characters.
     * For an ambiguous parse, the tree walked may not be the one getTree() chose - the extension checks the names match
     */
    private static void nodes(Object parseResult, Json.Obj result) {
        try {
            final List<Object> nodes = new ArrayList<Object>();
            Class<?> builderClass = Class.forName("org.nineml.coffeegrinder.trees.TreeBuilder");
            Object builder = java.lang.reflect.Proxy.newProxyInstance(builderClass.getClassLoader(), new Class<?>[] { builderClass }, new java.lang.reflect.InvocationHandler() {
                // within an attribute: what's in it is its text
                private int inAttribute = 0;
                private final java.util.ArrayDeque<String> marks = new java.util.ArrayDeque<String>();

                @Override
                public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
                    String name = method.getName();
                    if ("startNonterminal".equals(name)) {
                        @SuppressWarnings("unchecked")
                        Map<String, String> attributes = (Map<String, String>) args[1];
                        String mark = attributes == null ? null : attributes.get(MARK_ATTRIBUTE);
                        String rule = (String) call(args[0], "getName");
                        String outputName = attributes == null ? null : attributes.get(NAME_ATTRIBUTE);
                        marks.push(mark == null ? "^" : mark);
                        if (inAttribute == 0 && !rule.startsWith("$") && ("^".equals(mark) || "@".equals(mark))) {
                            nodes.add(Json.obj().with("kind", "@".equals(mark) ? "attribute" : "element").with("name", outputName != null ? outputName : rule)
                                .with("rule", rule).with("start", args[2]).with("end", args[3]));
                        }
                        if ("@".equals(mark)) {
                            inAttribute++;
                        }
                    } else if ("endNonterminal".equals(name)) {
                        if ("@".equals(marks.pop())) {
                            inAttribute--;
                        }
                    } else if ("hashCode".equals(name)) {
                        return System.identityHashCode(proxy);
                    } else if ("equals".equals(name)) {
                        return proxy == args[0];
                    } else if ("toString".equals(name)) {
                        return "IxmlParse.nodes";
                    }
                    return null;
                }
            });
            Object arborist = call(parseResult, "getArborist");
            arborist.getClass().getMethod("getTree", builderClass).invoke(arborist, builder);
            result.with("nodes", nodes);
        } catch (Exception | LinkageError e) {
            // no mapping
        }
    }

    /**
     * Where the parse is ambiguous: the forest's ambiguous nodes, each with its rule, the input it matched and the ways
     * it matched - each the symbols of a family, e.g. "expr, '+', expr". "ambiguities": [{"rule", "start", "end",
     * "ways"}], in characters
     */
    private static void ambiguities(Object parseResult, Json.Obj result) {
        try {
            Object forest = call(parseResult, "getForest");
            List<Object> ambiguities = new ArrayList<Object>();
            for (Object node : (List<?>) call(forest, "getAmbiguousNodes")) {
                Object symbol = call(node, "getSymbol");
                String rule = symbol != null && symbol.getClass().getSimpleName().equals("NonterminalSymbol") ? (String) call(symbol, "getName") : null;
                List<Object> ways = new ArrayList<Object>();
                for (Object family : (List<?>) call(node, "getFamilies")) {
                    Object[] rhs = (Object[]) call(family, "getRightHandSide");
                    StringBuilder way = new StringBuilder();
                    for (Object part : rhs == null ? new Object[0] : rhs) {
                        way.append(way.length() > 0 ? ", " : "").append(part);
                    }
                    ways.add(way.toString());
                }
                ambiguities.add(Json.obj().with("rule", rule).with("start", node.getClass().getField("leftExtent").get(node))
                    .with("end", node.getClass().getField("rightExtent").get(node)).with("ways", ways));
            }
            result.with("ambiguities", ambiguities);
        } catch (Exception | LinkageError e) {
            // not said where
        }
    }

    /**
     * Where the parse failed: CoffeeFilter's own line and column are of the last character it read, which may be the
     * one that failed - at the start of a terminal - or the one before it - within a literal, e.g. the 'a' of "Mai" for
     * "May". The chart (kept by setReturnChart) says where the terminal that failed starts: its last set with items is
     * there. So it failed there, if that's the last character read and it isn't one permitted; otherwise at the next.
     * "failedAt" and "terminalStart" count characters, not UTF-16 units; "rules" are those that were to match there,
     * other than CoffeeFilter's own ($...); "permittedHere" is false when CoffeeFilter's permitted characters are for
     * the one before
     */
    private static void chartFailure(Object document, String input, String tree, Json.Obj result) {
        try {
            Object parseResult = call(document, "getResult");
            int tokens = (Integer) call(parseResult, "getTokenCount");
            Object chart = call(parseResult, "getChart");
            int size = (Integer) call(chart, "size");
            int start = -1;
            List<?> items = null;
            for (int i = Math.min(size - 1, tokens); i >= 0; i--) {
                items = (List<?>) call(chart, "get", new Class<?>[] { int.class }, i);
                if (items != null && !items.isEmpty()) {
                    start = i;
                    break;
                }
            }
            if (start < 0) {
                return;
            }
            java.util.regex.Matcher unexpected = java.util.regex.Pattern.compile("<unexpected(?:\\s[^>]*)?>([^<]*)</unexpected>").matcher(tree);
            java.util.regex.Matcher permitted = java.util.regex.Pattern.compile("<permitted>([^<]*)</permitted>").matcher(tree);
            String found = unexpected.find() ? unexpected.group(1) : null;
            String allowed = permitted.find() ? permitted.group(1) : "";
            boolean foundPermitted = found != null && allowed.contains("'" + found + "'");
            boolean atStart = tokens - 1 == start && found != null && !foundPermitted;
            int failedAt = atStart ? start : tokens;
            Set<String> rules = new LinkedHashSet<String>();
            for (Object item : items) {
                Object state = item.getClass().getField("state").get(item);
                Object next = call(state, "nextSymbol");
                String name = next != null && next.getClass().getSimpleName().equals("NonterminalSymbol") ? (String) call(next, "getName") : null;
                if (name == null || name.startsWith("$")) {
                    Object symbol = state.getClass().getField("symbol").get(state);
                    name = symbol == null ? null : (String) call(symbol, "getName");
                }
                if (name != null && !name.startsWith("$")) {
                    rules.add(name);
                }
            }
            result.with("failedAt", Math.min(failedAt, input.codePointCount(0, input.length()))).with("terminalStart", start)
                .with("permittedHere", !(foundPermitted && tokens - 1 == start)).with("rules", new ArrayList<Object>(rules));
        } catch (Exception | LinkageError e) {
            // CoffeeFilter's own line and column
        }
    }

    private static Object call(Object target, String name) throws Exception {
        return call(target, name, new Class<?>[0]);
    }

    private static Object call(Object target, String name, Class<?>[] types, Object... args) throws Exception {
        Method method = target.getClass().getMethod(name, types);
        method.setAccessible(true);
        return method.invoke(target, args);
    }
}
