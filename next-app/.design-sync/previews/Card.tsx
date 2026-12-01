import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  Button,
  Badge,
  Avatar,
} from "next-app";

export function WithHeaderAndFooter() {
  return (
    <div className="w-80">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Klimagruppen</CardTitle>
            <Badge tone="success">Offentlig</Badge>
          </div>
          <CardDescription>
            Lokal handling for en grønnere by — alle er velkomne.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          342 medlemmer · 18 begivenheder i denne måned
        </CardContent>
        <CardFooter>
          <Button size="sm" fullWidth>
            Tilmeld
          </Button>
          <Button size="sm" variant="secondary" fullWidth>
            Del
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

export function SimpleContent() {
  return (
    <div className="w-80">
      <Card>
        <CardContent className="flex items-center gap-3">
          <Avatar name="Mette Nielsen" size="md" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Mette Nielsen</p>
            <p className="text-xs text-muted-foreground truncate">
              Tilmeldte sig Klimagruppen
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
